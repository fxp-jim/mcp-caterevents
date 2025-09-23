# MCP CaterEvents Server

This is a Model Context Protocol (MCP) server that provides integration with FileMaker for managing CaterEvents data.

## Features

- **Customer Search**: Search for customer records in the FileMaker 'People' table by name, email, or phone number.
- **Schedule Check**: Look up scheduled actions from the 'NextAction' table for specific time frames and persons.
- **Client Management**: Find exact client matches and create new client records.
- **Event Creation**: Create new event records in the CaterEvents table with date, time, and guest information.
- **Appointment Scheduling**: Create appointment records linked to clients and events.

## Setup

1. Install dependencies:
   ```
   npm install
   ```

2. Create a `.env` file in the root directory with your FileMaker credentials:
   ```
   FM_HOST=your-filemaker-host
   FM_DATABASE=your-database-name
   FM_USERNAME=your-username
   FM_PASSWORD=your-password
   ```

3. Build the project:
   ```
   npm run build
   ```

4. Run the server:
   ```
   node build/index.js
   ```

## Configuration

The server uses the MCP configuration in `.vscode/mcp.json` to run via stdio.

## Development

This project is built with TypeScript and uses the MCP SDK for server implementation.
