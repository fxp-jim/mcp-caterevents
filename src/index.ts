// Section: Imports - External libraries and modules needed for the MCP server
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

// Section: Environment Setup - Load configuration from .env file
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

// Section: Type Definitions - Interfaces for FileMaker data structures
interface Person {
  "Client ID": number;
  "First Name": string;
  "Last Name": string;
  "Email 1": string;
  "Phone 1": string;
  "Client Status": string;
}

interface NextAction {
    "Who's Action": string;
    "Action Description": string;
    "Action Date": string;
    "What To Do": string;
}

interface CreatedPersonResponse extends Person {}

interface ODataResponse<T> {
  value: T[];
}

// Section: Utility Functions - Helper functions for date/time processing and API formatting
function getDateRange(timeReference: string): { startDate: string; endDate: string } | null {
  const normalizedRef = timeReference.toLowerCase();
  const now = new Date();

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

function formatTimeForFileMaker(timeString: string): string | null {
  try {
    // Preprocessing: Add space before AM/PM if missing (e.g., "10AM" → "10 AM")
    const processedTimeString = timeString.replace(/(\d+)([APMapm]{2,})/i, '$1 $2');

    const formats = ['h:mm a', 'h a', 'ha', 'HH:mm', 'Hmm', 'H:mm', 'H'];
    let parsedDate: Date | null = null;
    for (const fmt of formats) {
      const dt = parse(processedTimeString, fmt, new Date());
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

// Section: Server Initialization - Create and configure the MCP server instance
const server = new McpServer({
  name: "filemaker-cater-events-server",
  version: "0.1.0",
  capabilities: {
    tools: {},
    resources: {},
    prompts: {},
  },
});

// Section: Resource Registrations - Define data schemas that AI clients can access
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

// Section: Tool Registrations - Define the available tools that AI clients can use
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
    const { FM_HOST, FM_DATABASE, FM_USERNAME, FM_PASSWORD } = process.env;

    if (!FM_HOST || !FM_DATABASE || !FM_USERNAME || !FM_PASSWORD) {
      return {
        isError: true,
        content: [{ type: "text", text: "Server configuration error: Missing FileMaker credentials in .env file." }],
      };
    }

    try {
      const sanitizedSearchTerm = search_term.replace(/'/g, "''");

      const filterQuery = [
        `contains("First Name", '${sanitizedSearchTerm}')`,
        `contains("Last Name", '${sanitizedSearchTerm}')`,
        `contains("Email 1", '${sanitizedSearchTerm}')`,
        `contains("Phone 1", '${sanitizedSearchTerm}')`
      ].join(' or ');

      const selectQuery = `"First Name","Last Name","Email 1","Phone 1","Client Status"`;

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

server.registerTool(
  "check_schedule",
  {
    title: "Check Schedule",
    description: "Looks up scheduled actions for a given person and time frame. Defaults to 'Today' if no time frame is specified.",
    inputSchema: {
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

server.registerTool(
  "find_exact_client",
  {
    title: "Find Exact Client",
    description: "Finds a single client based on an exact, case-insensitive match of (First Name + Last Name + Phone) OR (First Name + Last Name + Email).",
    inputSchema: {
      "First Name": z.string().describe("The client's first name."),
      "Last Name": z.string().describe("The client's last name."),
      "Email 1": z.string().optional().describe("The client's email address."),
      "Phone 1": z.string().optional().describe("The client's phone number."),
    },
  },
  async (args) => {
    const providedArgs = Object.fromEntries(Object.entries(args).filter(([_, v]) => v != null));

    const { FM_HOST, FM_DATABASE, FM_USERNAME, FM_PASSWORD } = process.env;
    if (!FM_HOST || !FM_DATABASE || !FM_USERNAME || !FM_PASSWORD) {
        return { isError: true, content: [{ type: "text", text: "Server configuration error" }] };
    }

    if (!providedArgs["Email 1"] && !providedArgs["Phone 1"]) {
        return { isError: true, content: [{ type: "text", text: "Error: You must provide either an email or a phone number to find an exact match." }] };
    }

    try {
        const nameFilter = `tolower("First Name") eq tolower('${providedArgs["First Name"]?.replace(/'/g, "''")}') and tolower("Last Name") eq tolower('${providedArgs["Last Name"]?.replace(/'/g, "''")}')`;

        let contactFilter = '';
        if (providedArgs["Email 1"]) {
            contactFilter = `tolower("Email 1") eq tolower('${providedArgs["Email 1"]?.replace(/'/g, "''")}')`;
        } else if (providedArgs["Phone 1"]) {
            contactFilter = `tolower("Phone 1") eq tolower('${providedArgs["Phone 1"]?.replace(/'/g, "''")}')`;
        }

        const filterQuery = `(${nameFilter}) and (${contactFilter})`;
        const selectQuery = `"Client ID"`;

        const encodedFilter = filterQuery.replace(/ /g, '%20');
        const encodedSelect = selectQuery.replace(/ /g, '%20');

        const queryString = `$filter=${encodedFilter}&$select=${encodedSelect}&$top=1`;
        const apiUrl = new URL(`https://${FM_HOST}`);
        apiUrl.pathname = `/fmi/odata/v4/${FM_DATABASE}/People`;
        apiUrl.search = queryString;

        const encodedCredentials = Buffer.from(`${FM_USERNAME}:${FM_PASSWORD}`).toString('base64');
        const response = await fetch(apiUrl, {
            method: 'GET',
            headers: { 'Authorization': `Basic ${encodedCredentials}`, 'Content-Type': 'application/json' },
        });

        if (!response.ok) throw new Error(`API request failed with status ${response.status}`);

        const data = (await response.json()) as ODataResponse<Person>;

        if (data.value.length > 0) {
            const clientId = data.value[0]["Client ID"];
            return { content: [{ type: "text", text: `Found existing client. ClientID: ${clientId}` }] };
        } else {
            return { content: [{ type: "text", text: "No exact match found for this client." }] };
        }
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : "An unknown error occurred.";
      return { isError: true, content: [{ type: "text", text: `Error finding client: ${errorMessage}` }] };
    }
  }
);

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
    const providedArgs = Object.fromEntries(Object.entries(args).filter(([_, v]) => v != null));

    const { FM_HOST, FM_DATABASE, FM_USERNAME, FM_PASSWORD } = process.env;
    if (!FM_HOST || !FM_DATABASE || !FM_USERNAME || !FM_PASSWORD) {
        return { isError: true, content: [{ type: "text", text: "Server configuration error" }] };
    }

    try {
        const apiUrl = `https://${FM_HOST}/fmi/odata/v4/${FM_DATABASE}/People`;
        const body = {
            ...providedArgs,
            "Client Status": "Came for Appt",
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

server.registerTool(
  "create_appointment",
  {
    title: "Create Appointment Record (Advanced Use Only)",
    description: "Creates appointment in NextAction table. WARNING: Only use after event is created. For new bookings, use schedule_full_appointment instead.",
    inputSchema: {
      "Client ID": z.number(),
      "Date of Event": z.string().describe("Format: YYYY-MM-DD"),
      "Start Time": z.string().describe("Format: h:mm a (e.g., 5:00 PM), '5PM', '10 AM'"),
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

// Section: Prompt Registrations - Define conversation prompts that guide AI usage of tools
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
    const schemaResource: EmbeddedResource = {
      type: "resource",
      resource: {
        uri: "mcp://filemaker/cater-events/people-schema",
        text: `FileMaker Customer Record Fields: First Name, Last Name, Email 1, Phone 1, Client Status.`
      }
    };

    return {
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

server.registerPrompt(
  "schedule_full_appointment",
  {
    title: "Schedule a Full Appointment (RECOMMENDED for booking)",
    description: "Complete appointment booking workflow: creates client, event, and appointment. Use this for all appointment bookings.",
    argsSchema: {
      "First Name": z.string(),
      "Last Name": z.string(),
      "Email 1": z.string().optional(),
      "Phone 1": z.string().optional(),
      "Date of Event": z.string().describe("The date of the event in YYYY-MM-DD format."),
      "Start Time": z.string().describe("The start time, e.g., '5:00 PM', '5PM', '10 AM'"),
      "End Time": z.string().describe("The end time, e.g., '6:30 PM', '630PM', '11 AM'"),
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
            text: `I MUST execute the complete appointment booking workflow for ${clientName}. Do NOT just describe the plan - I MUST call the actual tools in this exact sequence:

            1. Call find_exact_client with First Name: "${args["First Name"]}", Last Name: "${args["Last Name"]}", Email: "${args["Email 1"] || ''}", Phone: "${args["Phone 1"] || ''}"
            2. If no client found, call create_client with the same details
            3. Call create_event with the Client ID, Date: "${args["Date of Event"]}", Start Time: "${args["Start Time"]}", End Time: "${args["End Time"]}", Guests: "${args["Rate 1 Number of Guests"] || ''}"
            4. Call create_appointment with the same Client ID, Date, and Start Time

            Execute these tools immediately. Do not ask for permission or additional information.`
          }
        },
      ]
    };
  }
);

// Section: Main Execution - Start the MCP server and handle any startup errors
async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error("FileMaker CaterEvents MCP Server is running on stdio...");
}

main().catch((error) => {
  console.error("Fatal error in main():", error);
  process.exit(1);
});
