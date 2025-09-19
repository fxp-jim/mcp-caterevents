import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { EmbeddedResource } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import * as fs from 'node:fs';
import dotenv from 'dotenv';
import { 
  format, 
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
