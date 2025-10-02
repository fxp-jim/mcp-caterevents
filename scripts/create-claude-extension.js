#!/usr/bin/env node

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

console.log('Creating Claude Desktop extension...');

// Read the source TypeScript file
const sourcePath = path.join(__dirname, '..', 'src', 'index.ts');
let sourceCode = fs.readFileSync(sourcePath, 'utf8');

// Adapt the code for Claude Desktop
sourceCode = adaptCodeForClaudeDesktop(sourceCode);

// Ensure claude-desktop-extension directory exists
const extensionDir = path.join(__dirname, '..', 'claude-desktop-extension');
if (!fs.existsSync(extensionDir)) {
  fs.mkdirSync(extensionDir, { recursive: true });
}

// Write the adapted server.js
const serverPath = path.join(extensionDir, 'server.js');
fs.writeFileSync(serverPath, sourceCode);
console.log('Generated server.js');

// Generate manifest.json for Claude Desktop extension
const manifest = {
  "manifest_version": "0.2",
  "name": "caterevents-mcp",
  "display_name": "CaterEvents MCP Server",
  "version": "1.0.0",
  "description": "MCP server for FileMaker CaterEvents database integration - enables natural language interaction with customer management, event scheduling, and appointment booking",
  "author": {
    "name": "MCP CaterEvents Team"
  },
  "server": {
    "type": "node",
    "entry_point": "server.js",
    "mcp_config": {
      "command": "node",
      "args": ["${__dirname}/server.js"],
      "env": {
        "FM_HOST": "${user_config.fm_host}",
        "FM_DATABASE": "${user_config.fm_database}",
        "FM_USERNAME": "${user_config.fm_username}",
        "FM_PASSWORD": "${user_config.fm_password}"
      }
    }
  },
  "user_config": {
    "fm_host": {
      "type": "string",
      "title": "FileMaker Server Host",
      "description": "Your FileMaker server hostname or IP address (e.g., your-server.com or 192.168.1.100)",
      "required": true
    },
    "fm_database": {
      "type": "string",
      "title": "Database Name",
      "description": "Name of your FileMaker database containing the CaterEvents tables",
      "required": true
    },
    "fm_username": {
      "type": "string",
      "title": "FileMaker Username",
      "description": "Username with access to the CaterEvents database",
      "required": true
    },
    "fm_password": {
      "type": "string",
      "title": "FileMaker Password",
      "description": "Password for the FileMaker account",
      "sensitive": true,
      "required": true
    }
  },
  "tools": [
    {
      "name": "search_customers",
      "description": "Search for customer records by name, email, or phone number with fuzzy matching"
    },
    {
      "name": "check_schedule",
      "description": "Check scheduled appointments and actions for specific time periods (Today, Tomorrow, This Week, Next Week)"
    },
    {
      "name": "find_exact_client",
      "description": "Find exact client matches using name and contact method for reliable identification"
    },
    {
      "name": "create_client",
      "description": "Create new client records in the People table with validation"
    },
    {
      "name": "create_event",
      "description": "Create new catering event records with date, time, location, and guest count"
    },
    {
      "name": "create_appointment",
      "description": "Create appointment records linking clients to events in the NextAction table"
    }
  ],
  "prompts": [
    {
      "name": "schedule_full_appointment",
      "description": "Complete appointment booking workflow: client creation, event setup, and schedule entry",
      "arguments": ["client_info", "event_details"],
      "text": "Please help me schedule a full appointment. I need to create a client with the following information: ${arguments.client_info}, and then create an event with these details: ${arguments.event_details}. Please handle the complete workflow including finding or creating the client, setting up the event, and creating the appointment record."
    }
  ],
  "keywords": ["filemaker", "catering", "events", "appointments", "database", "mcp"],
  "license": "MIT"
};

const manifestPath = path.join(extensionDir, 'manifest.json');
fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
console.log('Generated manifest.json');

// Create package.json for the extension
const packageJson = {
  "name": "caterevents-mcp-claude-desktop",
  "version": "1.0.0",
  "type": "module",
  "main": "server.js",
  "dependencies": {
    "@modelcontextprotocol/sdk": "^1.17.4",
    "date-fns": "^4.1.0",
    "zod": "^3.25.76"
  }
};

const packagePath = path.join(extensionDir, 'package.json');
fs.writeFileSync(packagePath, JSON.stringify(packageJson, null, 2));
console.log('Created package.json for extension');

// Copy node_modules
const srcNodeModules = path.join(__dirname, '..', 'node_modules');
const destNodeModules = path.join(extensionDir, 'node_modules');

if (fs.existsSync(srcNodeModules)) {
  console.log('Copying node_modules...');
  copyDirectory(srcNodeModules, destNodeModules);
} else {
  console.log('Installing dependencies for extension...');
  // If node_modules doesn't exist, we could run npm install, but for now assume it exists
}

console.log('Claude Desktop extension created successfully!');
console.log('You can now run: cd claude-desktop-extension && npx @anthropic-ai/mcpb pack');

function adaptCodeForClaudeDesktop(code) {
  // Split into lines for easier processing
  const lines = code.split(/\r?\n/);

  // Filter out unwanted lines
  const filteredLines = lines.filter(line => {
    // Remove dotenv import
    if (line.trim() === "import dotenv from 'dotenv';") return false;
    // Remove fs import
    if (line.trim() === "import * as fs from 'node:fs';") return false;
    // Remove EmbeddedResource import
    if (line.trim() === 'import { EmbeddedResource } from "@modelcontextprotocol/sdk/types.js";') return false;
    return true;
  });

  // Join back
  code = filteredLines.join('\n');

  // Remove dotenv loading code (the entire try-catch block)
  const envSetupStart = code.indexOf('// Section: Environment Setup - Load configuration from .env file');
  const typeDefsStart = code.indexOf('// Section: Type Definitions', envSetupStart);
  if (envSetupStart !== -1 && typeDefsStart !== -1) {
    const before = code.substring(0, envSetupStart);
    const after = code.substring(typeDefsStart);
    code = before + '// Section: Environment Setup - Claude Desktop provides env vars through manifest configuration\n// No need to load .env file - credentials are injected by Claude Desktop\nconsole.error(\'Claude Desktop CaterEvents MCP Server starting...\');\n\n' + after;
  }

  // Convert TypeScript interfaces to JavaScript objects
  code = code.replace(/interface Person \{[\s\S]*?\}/, 'const Person = {};');
  code = code.replace(/interface NextAction \{[\s\S]*?\}/, 'const NextAction = {};');
  code = code.replace(/interface CreatedPersonResponse extends Person \{\}/, 'const CreatedPersonResponse = {};');
  code = code.replace(/interface ODataResponse<T> \{[\s\S]*?\}/, 'const ODataResponse = {};');

  // Update error messages to reference Claude Desktop settings
  code = code.replace(
    /Server configuration error: Missing FileMaker credentials in \.env file\./g,
    'Server configuration error: Missing FileMaker credentials. Please check your Claude Desktop extension settings.'
  );

  // Update other .env references
  code = code.replace(/Please ensure it exists and is configured\./g, 'Claude Desktop should provide these automatically.');

  // Remove dotenv from the error logging
  code = code.replace(/Successfully loaded environment variables from \.env file\./g, 'Environment variables loaded by Claude Desktop.');

  // Update the server name in the console log
  code = code.replace(/FileMaker CaterEvents MCP Server is running on stdio\.\.\./g, 'Claude Desktop CaterEvents MCP Server is running on stdio...');

  // Remove EmbeddedResource type annotations and usage in prompts
  code = code.replace(/: EmbeddedResource/g, '');
  code = code.replace(/const schemaResource: EmbeddedResource =/g, 'const schemaResource =');

  // Remove TypeScript type annotations but keep Zod schemas
  code = code.replace(/: \{ startDate: string; endDate: string \} \| null/g, '');
  code = code.replace(/: string \| null/g, '');
  code = code.replace(/: Date \| null/g, '');
  // Remove function parameter type annotations
  code = code.replace(/(\w+): string/g, '$1');
  code = code.replace(/(\w+): number/g, '$1');
  code = code.replace(/(\w+): Date/g, '$1');
  // Remove array type annotations - more specific pattern
  code = code.replace(/const (\w+): string\[\] =/g, 'const $1 =');
  // Also handle any remaining [] that might be left behind
  code = code.replace(/const (\w+)\[\] =/g, 'const $1 =');
  // Don't remove Zod schema type annotations in inputSchema
  // Remove other type annotations
  code = code.replace(/\|\| null/g, ''); // Remove | null from return types
  code = code.replace(/ as ODataResponse<Person>/g, '');
  code = code.replace(/ as ODataResponse<NextAction>/g, '');
  code = code.replace(/ as CreatedPersonResponse/g, '');
  // Remove remaining type assertions
  code = code.replace(/ as string/g, '');

  return code;
}

function copyDirectory(src, dest) {
  if (!fs.existsSync(dest)) {
    fs.mkdirSync(dest, { recursive: true });
  }

  const entries = fs.readdirSync(src, { withFileTypes: true });

  for (const entry of entries) {
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);

    if (entry.isDirectory()) {
      copyDirectory(srcPath, destPath);
    } else {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}
