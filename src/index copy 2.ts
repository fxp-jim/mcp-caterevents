import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { EmbeddedResource } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import * as fs from 'node:fs';
import dotenv from 'dotenv';
import { 
  format,
  parse, 
  startOfToday, 
  endOfToday, 
  startOfTomorrow, 
  endOfTomorrow, 
  startOfWeek, 
  endOfWeek, 
  addDays 
} from "date-fns";

// Attempt to load environment variables from a .env file
try {
  if (fs.existsSync('.env')) {
    const envFileContent = fs.readFileSync('.env');
    const envConfig = dotenv.parse(envFileContent);
    for (const key in envConfig) {
      process.env[key] = envConfig[key];
    }
    console.error('Successfully loaded environment variables from .env file.');
  } else {
    console.error('.env file not found. Please ensure it exists and is configured.');
  }
} catch (e) {
  console.error('Failed to load or parse .env file:', e);
}

// Define the structure of a Person record from the FileMaker OData API
interface Person {
  "Client ID": number;
  "First Name": string;
  "Last Name": string;
  "Email 1": string;
  "Phone 1": string;
  "Client Status": string;
}

// Interface representing a scheduled action from the "NextAction" table
interface NextAction {
    "Who's Action": string;
    "Action Description": string;
    "Action Date": string; // The raw date string from FileMaker
    "What To Do": string;
}

// NEW: Interface for the response when creating a new client
interface CreatedPersonResponse extends Person {}

// Define the generic structure for an OData API response
interface ODataResponse<T> {
  value: T[];
}

// Create the MCP server instance with basic configuration
const server = new McpServer({
  name: "filemaker-cater-events-server",
  version: "0.1.0",
  // Declare the server's capabilities (tools, resources, prompts)
  capabilities: {
    tools: {},
    resources: {},
    prompts: {},
  },
});

// Helper function to translate human-readable time references into date ranges
/**
 * Translates a human-readable time reference into a start and end date.
 * NOTE: It returns dates in 'YYYY-MM-DD' format, which is the OData standard
 * for querying date fields, even if FileMaker displays them differently.
 * @param timeReference The string to translate (e.g., "Today", "This Week")
 * @returns An object with startDate and endDate, or null if the reference is invalid.
 */
function getDateRange(timeReference: string): { startDate: string; endDate: string } | null {
  // Convert the input to lowercase to make it case-insensitive
  const normalizedRef = timeReference.toLowerCase();
  const now = new Date();

  // Switch on the normalized, lowercase reference
  switch (normalizedRef) {
    case 'today':
      return {
        startDate: format(startOfToday(), 'yyyy-MM-dd'),
        endDate: format(endOfToday(), 'yyyy-MM-dd'),
      };
    case 'tomorrow':
      return {
        startDate: format(startOfTomorrow(), 'yyyy-MM-dd'),
        endDate: format(endOfTomorrow(), 'yyyy-MM-dd'),
      };
    case 'this week':
      return {
        startDate: format(startOfWeek(now, { weekStartsOn: 0 }), 'yyyy-MM-dd'),
        endDate: format(endOfWeek(now, { weekStartsOn: 0 }), 'yyyy-MM-dd'),
      };
    case 'next week':
      const dayInNextWeek = addDays(now, 7);
      return {
        startDate: format(startOfWeek(dayInNextWeek, { weekStartsOn: 0 }), 'yyyy-MM-dd'),
        endDate: format(endOfWeek(dayInNextWeek, { weekStartsOn: 0 }), 'yyyy-MM-dd'),
      };
    default:
      return null;
  }
}

// NEW: Helper to format time strings for FileMaker OData POST requests
/**
 * Parses a user-friendly time and formats it for the FileMaker API.
 * @param timeString A string like "5:00 PM", "17:00", or "5pm"
 * @returns A string in HH:mm:ss format, or null if invalid.
 */
function formatTimeForFileMaker(timeString: string): string | null {
  try {
    // Attempt to parse various common time formats
    const formats = ['h:mm a', 'h a', 'HH:mm', 'HHmm'];
    let parsedDate: Date | null = null;
    for (const fmt of formats) {
      const dt = parse(timeString, fmt, new Date());
      if (!isNaN(dt.getTime())) {
        parsedDate = dt;
        break;
      }
    }

    if (!parsedDate) {
      throw new Error('Invalid time format');
    }
    return format(parsedDate, 'HH:mm:ss');
  } catch (error) {
    console.error(`Could not parse time: ${timeString}`, error);
    return null;
  }
}

// Register a resource to describe the customer data schema
// This helps AI clients understand the structure of customer data returned by tools
server.registerResource(
  "customer_schema",
  "mcp://filemaker/cater-events/people-schema",
  {
    title: "Customer Record Schema",
    description: "Describes the fields available for a customer record.",
    mimeType: "text/plain",
  },
  async (uri) => {
    const schemaDescription = `
    FileMaker Customer Record Fields:
    - First Name: The customer's first name (Text).
    - Last Name: The customer's last name (Text).
    - Email 1: The customer's primary email address (Text).
    - Phone 1: The customer's primary phone number (Text).
    - Client Status: The current status of the client (Text).
    `;
    return {
      contents: [{
        uri: uri.href,
        text: schemaDescription
      }]
    };
  }
);


// Register the tool for searching customers
server.registerTool(
  "search_customers",
  {
    title: "Search CaterEvents Customers",
    description: "Searches for customer records in the FileMaker 'People' table by name, email, or phone number.",
    inputSchema: {
      search_term: z.string().describe("The name, email, or phone to search for."),
    },
  },
  async ({ search_term }) => {
    // Retrieve credentials from environment variables
    const { FM_HOST, FM_DATABASE, FM_USERNAME, FM_PASSWORD } = process.env;

    if (!FM_HOST || !FM_DATABASE || !FM_USERNAME || !FM_PASSWORD) {
      return {
        isError: true,
        content: [{ type: "text", text: "Server configuration error: Missing FileMaker credentials in .env file." }],
      };
    }

    try {
      // For OData, single quotes in string literals must be escaped by doubling them.
      const sanitizedSearchTerm = search_term.replace(/'/g, "''");

      const filterQuery = [
        `contains("First Name", '${sanitizedSearchTerm}')`,
        `contains("Last Name", '${sanitizedSearchTerm}')`,
        `contains("Email 1", '${sanitizedSearchTerm}')`,
        `contains("Phone 1", '${sanitizedSearchTerm}')`
      ].join(' or ');

      // Use double quotes around field names as required by FileMaker API
      // The API requires fields with spaces to be quoted in both $select and $filter
      const selectQuery = `"First Name","Last Name","Email 1","Phone 1","Client Status"`;

      // Encode spaces to '%20' in query parameters
      const encodedFilter = filterQuery.replace(/ /g, '%20');
      const encodedSelect = selectQuery.replace(/ /g, '%20');

      const queryString = `$filter=${encodedFilter}&$select=${encodedSelect}&$top=10`;
      const apiUrl = `https://${FM_HOST}/fmi/odata/v4/${FM_DATABASE}/People?${queryString}`;
      
      console.error(`Executing OData Query: ${apiUrl}`);

      const encodedCredentials = Buffer.from(`${FM_USERNAME}:${FM_PASSWORD}`).toString('base64');

      const response = await fetch(apiUrl, {
        method: 'GET',
        headers: {
          'Authorization': `Basic ${encodedCredentials}`,
          'Content-Type': 'application/json',
        },
      });

      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`API request failed with status ${response.status}: ${errorText}`);
      }

      const data = (await response.json()) as ODataResponse<Person>;
      
      if (data.value.length === 0) {
        return {
          content: [{ type: "text", text: `No customers found matching "${search_term}".` }],
        };
      }

      // Format the results into a human-readable string
      const formattedResults = data.value.map(person => {
        return [
          `Name: ${person["First Name"] || ''} ${person["Last Name"] || ''}`.trim(),
          `Email: ${person["Email 1"] || 'N/A'}`,
          `Phone: ${person["Phone 1"] || 'N/A'}`,
          `Status: ${person["Client Status"] || 'N/A'}`
        ].join('\n');
      }).join('\n---\n');

      return {
        content: [{ type: "text", text: `Found ${data.value.length} matching customer(s):\n\n${formattedResults}` }],
      };

    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : "An unknown error occurred.";
      console.error("Error in search_customers tool:", errorMessage);
      return {
        isError: true,
        content: [{ type: "text", text: `Failed to search for customers. Reason: ${errorMessage}` }],
      };
    }
  }
);

// Register a prompt to guide AI usage of the customer search tool
server.registerPrompt(
  "find_customer",
  {
    title: "Find Customer Information",
    description: "Creates a request to find a customer and summarize their details.",
    argsSchema: {
      customer_name: z.string().describe("The name of the customer to look up."),
    }
  },
  ({ customer_name }) => {
    // Embed the schema resource to give the AI context about the data structure
    const schemaResource: EmbeddedResource = {
      type: "resource",
      resource: {
        uri: "mcp://filemaker/cater-events/people-schema",
        // Include a text summary of the resource for AI context
        text: `FileMaker Customer Record Fields: First Name, Last Name, Email 1, Phone 1, Client Status.`
      }
    };

    return {
      // Structure messages with separate objects for text and resource content
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: `Please use the search tool to find a customer named "${customer_name}" and provide a summary of their details based on the attached schema.`,
          },
        },
        {
          role: "user",
          content: schemaResource,
        }
      ]
    };
  }
);

// Register a resource describing the schedule schema
server.registerResource(
  "schedule_schema",
  "mcp://filemaker/cater-events/schedule-schema",
  {
    title: "Schedule/Action Record Schema",
    description: "Describes the fields available for a schedule or action record from the 'NextAction' table.",
    mimeType: "text/plain",
  },
  async (uri) => {
    const schemaDescription = `
    FileMaker "NextAction" Record Fields:
    - Who's Action: The name of the person assigned to the action.
    - Action Description: A brief description of the action.
    - Action Date: The date the action is scheduled for.
    - What To Do: Detailed instructions for the action.
    `;
    return {
      contents: [{
        uri: uri.href,
        text: schemaDescription
      }]
    };
  }
);

// Register the tool for checking schedules
server.registerTool(
  "check_schedule",
  {
    title: "Check Schedule",
    description: "Looks up scheduled actions for a given person and time frame. Defaults to 'Today' if no time frame is specified.",
    inputSchema: {
      // Make time_reference optional with a default value
      time_reference: z.enum(["Today", "Tomorrow", "This Week", "Next Week"])
        .optional()
        .default("Today")
        .describe("The time frame to search. Defaults to 'Today' if not provided."),
      person_name: z.string().optional()
        .describe("Optional. The name of the person to filter actions for (e.g., 'Eileen LaPlanche')."),
    },
  },
  async ({ time_reference, person_name }) => {
    const { FM_HOST, FM_DATABASE, FM_USERNAME, FM_PASSWORD } = process.env;

    if (!FM_HOST || !FM_DATABASE || !FM_USERNAME || !FM_PASSWORD) {
      return { isError: true, content: [{ type: "text", text: "Server configuration error: Missing FileMaker credentials." }] };
    }

    try {
      const dateRange = getDateRange(time_reference);
      if (!dateRange) {
        return { isError: true, content: [{ type: "text", text: `Invalid time reference: "${time_reference}"` }] };
      }

      const filterConditions: string[] = [
        `"Action Date" ge ${dateRange.startDate}`,
        `"Action Date" le ${dateRange.endDate}`
      ];

      if (person_name) {
        const sanitizedName = person_name.replace(/'/g, "''");
        filterConditions.push(`contains("Who's Action", '${sanitizedName}')`);
      }

      const filterQuery = filterConditions.join(' and ');
      const selectQuery = `"Who's Action","Action Description","Action Date","What To Do"`;

      const encodedFilter = filterQuery.replace(/ /g, '%20');
      const encodedSelect = selectQuery.replace(/ /g, '%20');

      const queryString = `$filter=${encodedFilter}&$select=${encodedSelect}&$orderby="Action Date"`;
      const apiUrl = new URL(`https://${FM_HOST}`);
      apiUrl.pathname = `/fmi/odata/v4/${FM_DATABASE}/NextAction`;
      apiUrl.search = queryString;

      console.error(`Executing OData Query: ${apiUrl.href}`);
      
      const encodedCredentials = Buffer.from(`${FM_USERNAME}:${FM_PASSWORD}`).toString('base64');
      const response = await fetch(apiUrl, {
        method: 'GET',
        headers: { 'Authorization': `Basic ${encodedCredentials}`, 'Content-Type': 'application/json' },
      });

      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`API request failed with status ${response.status}: ${errorText}`);
      }

      const data = (await response.json()) as ODataResponse<NextAction>;

      if (data.value.length === 0) {
        const personText = person_name ? ` for ${person_name}` : '';
        return { content: [{ type: "text", text: `No actions scheduled ${time_reference.toLowerCase()}${personText}.` }] };
      }

      const formattedResults = data.value.map(action => {
        const displayDate = format(new Date(action["Action Date"] + 'T00:00:00'), 'M/d/yyyy');
        return [
          `Date: ${displayDate}`,
          `Who: ${action["Who's Action"]}`,
          `Action: ${action["Action Description"]}`,
          `Details: ${action["What To Do"]}`
        ].join('\n');
      }).join('\n---\n');

      const personText = person_name ? ` for ${person_name}` : '';
      return { content: [{ type: "text", text: `Found ${data.value.length} action(s) scheduled ${time_reference.toLowerCase()}${personText}:\n\n${formattedResults}` }] };

    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : "An unknown error occurred.";
      console.error("Error in check_schedule tool:", errorMessage);
      return { isError: true, content: [{ type: "text", text: `Failed to check schedule. Reason: ${errorMessage}` }] };
    }
  }
);

// Register a prompt to guide AI usage of the schedule check tool
server.registerPrompt(
  "summarize_schedule",
  {
    title: "Summarize Schedule",
    description: "Creates a request to find and summarize a person's schedule.",
    argsSchema: {
      time_reference: z.enum(["Today", "Tomorrow", "This Week", "Next Week"]),
      person_name: z.string().optional(),
    }
  },
  ({ time_reference, person_name }) => {
    const schemaResource: EmbeddedResource = {
      type: "resource",
      resource: {
        uri: "mcp://filemaker/cater-events/schedule-schema",
        // Include a text summary of the resource
        text: "Schema for a schedule record: Who's Action, Action Description, Action Date, What To Do."
      }
    };
    const personText = person_name ? ` for ${person_name}` : '';
    return {
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: `Please use the check_schedule tool to find the schedule ${time_reference.toLowerCase()}${personText} and provide a summary based on the attached schema.`,
          },
        },
        {
          role: "user",
          content: schemaResource
        }
      ]
    };
  }
);

// Tool to find an exact client match for creating appointments.
server.registerTool(
  "find_exact_client",
  {
    title: "Find Exact Client",
    description: "Finds a single client based on a case-insensitive match of (First Name + Last Name + Phone) OR (First Name + Last Name + Email).",
    inputSchema: {
      "First Name": z.string().describe("The client's first name."),
      "Last Name": z.string().describe("The client's last name."),
      "Email 1": z.string().optional().describe("The client's email address."),
      "Phone 1": z.string().optional().describe("The client's phone number."),
    },
  },
  async (args) => {
    const { "First Name": firstName, "Last Name": lastName, "Email 1": email, "Phone 1": phone } = args;
    const { FM_HOST, FM_DATABASE, FM_USERNAME, FM_PASSWORD } = process.env;

    if (!FM_HOST || !FM_DATABASE || !FM_USERNAME || !FM_PASSWORD) {
        return { isError: true, content: [{ type: "text", text: "Server configuration error" }] };
    }
    
    if (!email && !phone) {
        return { isError: true, content: [{ type: "text", text: "Error: You must provide either an email or a phone number to find an exact match." }] };
    }
    
    try {
        // This query logic is correct, as proven by your Postman test.
        const s_firstName = firstName.replace(/'/g, "''");
        const s_lastName = lastName.replace(/'/g, "''");
        const s_email = email?.replace(/'/g, "''");
        const s_phone = phone?.replace(/'/g, "''");

        const nameFilter = `toupper("First Name") eq '${s_firstName.toUpperCase()}' and toupper("Last Name") eq '${s_lastName.toUpperCase()}'`;
        
        const orConditions: string[] = [];

        if (s_email) {
            const emailFilter = `toupper("Email 1") eq '${s_email.toUpperCase()}'`;
            orConditions.push(`(${nameFilter} and ${emailFilter})`);
        }
        if (s_phone) {
            const phoneFilter = `toupper("Phone 1") eq '${s_phone.toUpperCase()}'`;
            orConditions.push(`(${nameFilter} and ${phoneFilter})`);
        }
        
        const filterQuery = orConditions.join(' or ');
        const selectQuery = `"Client ID"`;
        
        const encodedFilter = filterQuery.replace(/ /g, '%20');
        const encodedSelect = selectQuery.replace(/ /g, '%20');
        
        const queryString = `$filter=${encodedFilter}&$select=${encodedSelect}&$top=1`;
        const apiUrl = new URL(`https://${FM_HOST}`);
        apiUrl.pathname = `/fmi/odata/v4/${FM_DATABASE}/People`;
        apiUrl.search = queryString;

        console.error(`Executing OData Query: ${apiUrl.href}`);
        
        const encodedCredentials = Buffer.from(`${FM_USERNAME}:${FM_PASSWORD}`).toString('base64');
        const response = await fetch(apiUrl, {
            method: 'GET',
            headers: { 'Authorization': `Basic ${encodedCredentials}`, 'Content-Type': 'application/json' },
            redirect: 'follow', // FIX: Tell fetch to automatically follow redirects, just like Postman.
        });

        if (!response.ok) {
          const errorText = await response.text();
          throw new Error(`API request failed with status ${response.status}: ${errorText}`);
        }

        const data = (await response.json()) as ODataResponse<Person>;

        if (data.value.length > 0) {
            const clientId = data.value[0]["Client ID"];
            return { content: [{ type: "text", text: `Found existing client. ClientID: ${clientId}` }] };
        } else {
            return { content: [{ type: "text", text: "No exact match found for this client." }] };
        }
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : "An unknown error occurred.";
      console.error("Error in find_exact_client tool:", errorMessage);
      return { isError: true, content: [{ type: "text", text: `Error finding client: ${errorMessage}` }] };
    }
  }
);

// NEW: Tool to create a new client record.
server.registerTool(
  "create_client",
  {
    title: "Create Client",
    description: "Creates a new client record in the People table.",
    inputSchema: {
      "First Name": z.string(),
      "Last Name": z.string(),
      "Email 1": z.string().optional(),
      "Phone 1": z.string().optional(),
    },
  },
  async (args) => {
    // Omit fields that are not provided from args
    const providedArgs = Object.fromEntries(Object.entries(args).filter(([_, v]) => v != null));

    const { FM_HOST, FM_DATABASE, FM_USERNAME, FM_PASSWORD } = process.env;
    if (!FM_HOST || !FM_DATABASE || !FM_USERNAME || !FM_PASSWORD) {
        return { isError: true, content: [{ type: "text", text: "Server configuration error" }] };
    }
    
    try {
        const apiUrl = `https://${FM_HOST}/fmi/odata/v4/${FM_DATABASE}/People`;
        const body = {
            ...providedArgs,
            "Client Status": "Came for Appt", // Explicitly set status, overriding default
        };
        
        const encodedCredentials = Buffer.from(`${FM_USERNAME}:${FM_PASSWORD}`).toString('base64');
        const response = await fetch(apiUrl, {
            method: 'POST',
            headers: { 'Authorization': `Basic ${encodedCredentials}`, 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
        });

        if (!response.ok) {
          const errorText = await response.text();
          throw new Error(`API request failed with status ${response.status}: ${errorText}`);
        }

        const newRecord = (await response.json()) as CreatedPersonResponse;
        const newClientId = newRecord["Client ID"];

        if (!newClientId) {
          throw new Error("API did not return a Client ID for the new record.");
        }

        return { content: [{ type: "text", text: `Successfully created new client. New ClientID: ${newClientId}` }] };
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : "An unknown error occurred.";
      return { isError: true, content: [{ type: "text", text: `Error creating client: ${errorMessage}` }] };
    }
  }
);

// NEW: Tool to create a new event record.
server.registerTool(
  "create_event",
  {
    title: "Create Event",
    description: "Creates a new event record in the CaterEvents table.",
    inputSchema: {
      "Client ID": z.number(),
      "Date of Event": z.string().describe("Format: YYYY-MM-DD"),
      "Start Time": z.string().describe("Format: h:mm a (e.g., 5:00 PM)"),
      "End Time": z.string().describe("Format: h:mm a (e.g., 6:00 PM)"),
      "Rate 1 Number of Guests": z.number().optional(),
    },
  },
  async (args) => {
    // Omit fields that are not provided from args
    const providedArgs = Object.fromEntries(Object.entries(args).filter(([_, v]) => v != null));
    
    const { FM_HOST, FM_DATABASE, FM_USERNAME, FM_PASSWORD } = process.env;
    if (!FM_HOST || !FM_DATABASE || !FM_USERNAME || !FM_PASSWORD) {
        return { isError: true, content: [{ type: "text", text: "Server configuration error" }] };
    }
    
    try {
        const startTime = formatTimeForFileMaker(providedArgs["Start Time"] as string);
        const endTime = formatTimeForFileMaker(providedArgs["End Time"] as string);

        if (!startTime || !endTime) {
            throw new Error("Invalid Start Time or End Time format.");
        }

        const apiUrl = `https://${FM_HOST}/fmi/odata/v4/${FM_DATABASE}/CaterEvents`;
        const body = {
            ...providedArgs,
            "Start Time": startTime,
            "End Time": endTime,
        };

        const encodedCredentials = Buffer.from(`${FM_USERNAME}:${FM_PASSWORD}`).toString('base64');
        const response = await fetch(apiUrl, {
            method: 'POST',
            headers: { 'Authorization': `Basic ${encodedCredentials}`, 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
        });

        if (!response.ok) {
          const errorText = await response.text();
          throw new Error(`API request failed with status ${response.status}: ${errorText}`);
        }
        
        return { content: [{ type: "text", text: `Successfully created new event for ClientID ${providedArgs["Client ID"]}.` }] };
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : "An unknown error occurred.";
      return { isError: true, content: [{ type: "text", text: `Error creating event: ${errorMessage}` }] };
    }
  }
);

// NEW: Tool to create a new appointment record.
server.registerTool(
  "create_appointment",
  {
    title: "Create Appointment",
    description: "Creates a new appointment record in the NextAction table.",
    inputSchema: {
      "Client ID": z.number(),
      "Date of Event": z.string().describe("Format: YYYY-MM-DD"),
      "Start Time": z.string().describe("Format: h:mm a (e.g., 5:00 PM)"),
    },
  },
  async (args) => {
    const { FM_HOST, FM_DATABASE, FM_USERNAME, FM_PASSWORD } = process.env;
    if (!FM_HOST || !FM_DATABASE || !FM_USERNAME || !FM_PASSWORD) {
        return { isError: true, content: [{ type: "text", text: "Server configuration error" }] };
    }
    
    try {
        const startTime = formatTimeForFileMaker(args["Start Time"]);
        if (!startTime) {
            throw new Error("Invalid Start Time format.");
        }

        const apiUrl = `https://${FM_HOST}/fmi/odata/v4/${FM_DATABASE}/NextAction`;
        const body = {
            "LinkPeopleID": args["Client ID"],
            "Action Date": args["Date of Event"],
            "Start Time": startTime,
            "What To Do": "Appointment",
            "Available": "Booked",
            "SubType": "**EVENT**",
        };

        const encodedCredentials = Buffer.from(`${FM_USERNAME}:${FM_PASSWORD}`).toString('base64');
        const response = await fetch(apiUrl, {
            method: 'POST',
            headers: { 'Authorization': `Basic ${encodedCredentials}`, 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
        });
        
        if (!response.ok) {
          const errorText = await response.text();
          throw new Error(`API request failed with status ${response.status}: ${errorText}`);
        }
        
        return { content: [{ type: "text", text: "Successfully created the final appointment record." }] };
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : "An unknown error occurred.";
      return { isError: true, content: [{ type: "text", text: `Error creating appointment: ${errorMessage}` }] };
    }
  }
);

// NEW: Orchestrator prompt for the full appointment booking workflow.
server.registerPrompt(
  "schedule_full_appointment",
  {
    title: "Schedule a Full Appointment",
    description: "Gathers all necessary information to create a client, event, and appointment.",
    argsSchema: {
      "First Name": z.string(),
      "Last Name": z.string(),
      "Email 1": z.string().optional(),
      "Phone 1": z.string().optional(),
      "Date of Event": z.string().describe("The date of the event in YYYY-MM-DD format."),
      "Start Time": z.string().describe("The start time, e.g., '5:00 PM'"),
      "End Time": z.string().describe("The end time, e.g., '6:30 PM'"),
      "Rate 1 Number of Guests": z.string().optional(),
    },
  },
  (args) => {
    const clientName = `${args["First Name"]} ${args["Last Name"]}`;
    return {
      messages: [
        {
          role: "assistant",
          content: {
            type: "text",
            text: `Understood. I will now book the appointment for ${clientName}.
            
            My plan is as follows:
            1. Search for an existing client named ${clientName} with the provided contact details.
            2. If no exact match is found, create a new client record.
            3. Use the Client ID to create the event for ${args["Date of Event"]}.
            4. Create the final appointment record in the schedule.
            
            I will now begin executing this plan by calling the necessary tools.`
          }
        },
      ]
    };
  }
);

// This is our main function that runs the server
async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error("FileMaker CaterEvents MCP Server is running on stdio...");
}

// Run the main function and handle any fatal errors
main().catch((error) => {
  console.error("Fatal error in main():", error);
  process.exit(1);
});
