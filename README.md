# MCP CaterEvents Server

This is a Model Context Protocol (MCP) server that provides integration with FileMaker for managing CaterEvents data. It supports both development workflows and build-time generation of Claude Desktop extensions.

## Features

- **Customer Search**: Search for customer records in the FileMaker 'People' table by name, email, or phone number with fuzzy matching
- **Schedule Check**: Look up scheduled actions from the 'NextAction' table for specific time frames (Today, Tomorrow, This Week, Next Week)
- **Client Management**: Find exact client matches using name + contact method, and create new client records
- **Event Creation**: Create new event records in the CaterEvents table with date, time, location, and guest information
- **Appointment Scheduling**: Create appointment records linked to clients and events with complete booking workflow

## Research & Analysis

This project includes research on LLM behavior with MCP tools, revealing autonomous tool discovery capabilities that go beyond the current MCP specification. See [docs/research/llm-prompt-handling-findings.md](docs/research/llm-prompt-handling-findings.md) for detailed findings on how different LLM models interact with MCP servers.

## Quick Start - Claude Desktop Extension

### Build and Install Extension

1. **Clone and install dependencies**:
   ```bash
   git clone <repository-url>
   cd mcp-caterevents
   npm install
   ```

2. **Build Claude Desktop extension**:
   ```bash
   npm run build:claude-desktop
   ```

3. **Install in Claude Desktop**:
   - Open Claude Desktop
   - Go to Settings → Extensions
   - Drag and drop the generated `claude-desktop-extension/claude-desktop-extension.mcpb` file
   - Configure FileMaker credentials in the extension settings

### Extension Configuration

When installing the extension, you'll need to provide:
- **FileMaker Server Host**: Your FileMaker server hostname or IP address
- **Database Name**: Name of your FileMaker database containing CaterEvents tables
- **Username**: FileMaker account username with appropriate permissions
- **Password**: FileMaker account password

## Development Workflow

### Prerequisites

- Node.js 18+
- TypeScript
- Access to FileMaker database

### Development Setup

1. **Install dependencies**:
   ```bash
   npm install
   ```

2. **Create development environment file** (optional for development):
   ```bash
   # .env
   FM_HOST=your-filemaker-host
   FM_DATABASE=your-database-name
   FM_USERNAME=your-username
   FM_PASSWORD=your-password
   ```

3. **Build the project**:
   ```bash
   npm run build
   ```

4. **Run in development mode**:
   ```bash
   npm start
   ```

### Project Structure

```
├── src/
│   └── index.ts              # Main MCP server implementation
├── scripts/
│   └── create-claude-extension.js  # Build-time extension generator
├── claude-desktop-extension/ # Generated Claude Desktop extension (ignored)
├── memory-bank/              # Project documentation and context
├── build/                    # Compiled TypeScript output
└── package.json
```

### Build Scripts

- `npm run build` - Compile TypeScript to JavaScript
- `npm run build:claude-desktop` - Generate complete Claude Desktop extension
- `npm start` - Run development server (requires .env file)

## Architecture

### Build-Time Extension Generation

This project uses a unique build-time extension generation approach:

1. **Single Source of Truth**: All logic resides in TypeScript (`src/index.ts`)
2. **Automated Adaptation**: Build script converts TypeScript to JavaScript and adapts for Claude Desktop environment
3. **Dependency Bundling**: All required Node.js modules are bundled into the extension
4. **Configuration Injection**: Claude Desktop provides credentials through extension settings

### Code Adaptation Process

The build script (`scripts/create-claude-extension.js`) automatically:
- Removes TypeScript type annotations
- Converts interfaces to JavaScript objects
- Removes dotenv imports and loading code
- Updates error messages for Claude Desktop environment
- Generates proper `manifest.json` with user configuration fields
- Bundles all dependencies

## API Reference

### Tools

#### `search_customers`
Search for customer records by name, email, or phone number.
- **Input**: `search_term` (string)
- **Returns**: Array of matching customer records

#### `check_schedule`
Check scheduled appointments for specific time frames and persons.
- **Input**:
  - `time_reference`: "Today" | "Tomorrow" | "This Week" | "Next Week"
  - `person_name`: Optional person name filter
- **Returns**: Array of scheduled actions

#### `find_exact_client`
Find exact client matches using name + contact method.
- **Input**:
  - `First Name`, `Last Name` (required)
  - `Email 1` or `Phone 1` (one required)
- **Returns**: Client ID if found

#### `create_client`
Create new client records in People table.
- **Input**: `First Name`, `Last Name`, `Email 1` (optional), `Phone 1` (optional)
- **Returns**: New client ID

#### `create_event`
Create new event records in CaterEvents table.
- **Input**: `Client ID`, `Date of Event`, `Start Time`, `End Time`, `Rate 1 Number of Guests` (optional)
- **Returns**: Success confirmation

#### `create_appointment`
Create appointment records (advanced use - prefer `schedule_full_appointment` prompt).
- **Input**: `Client ID`, `Date of Event`, `Start Time`
- **Returns**: Success confirmation

### Prompts

#### `schedule_full_appointment`
Complete appointment booking workflow that handles client creation, event setup, and appointment scheduling in sequence.

## Contributing

1. Make changes to `src/index.ts`
2. Test with `npm start` (development mode)
3. Build extension with `npm run build:claude-desktop`
4. Test extension installation in Claude Desktop

## License

MIT
