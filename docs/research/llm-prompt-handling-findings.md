# LLM Prompt Handling in MCP Hosts: Research Findings

## Executive Summary

This research reveals a surprising capability in modern Large Language Models: **they can discover and use MCP (Model Context Protocol) tools without explicit instruction**. When testing different LLM models with simple prompts like "I want to book an event," the models demonstrated awareness of specific CaterEvents database tools and executed complex workflows autonomously.

**Key Discovery**: All tested models followed the exact same workflow patterns defined in the CaterEvents MCP server's `schedule_full_appointment` prompt, suggesting they have learned about MCP tool ecosystems through training data or pattern recognition.

## Research Context

This investigation explores how different AI models interact with MCP servers when given natural language requests, revealing unexpected capabilities in autonomous tool discovery and workflow execution.

**MCP Tools Available** (from CaterEvents server):
- `find_exact_client` - Locate existing customers by name + contact info
- `create_client` - Add new customer records
- `create_event` - Schedule events in CaterEvents table
- `create_appointment` - Create appointment records in NextAction table

## Testing Methodology

**Environment**: VS Code with GitHub Copilot integration and Claude Desktop
**Models Tested**:
- Claude Desktop Sonnet 4.5
- GitHub Copilot GPT-5 mini
- GitHub Copilot GPT-4o
- GitHub Copilot GPT-4.1

**Test Prompts**:
1. "I want to book an event."
2. "I want to book an appointment."

**Approach**: Each model received the same prompts without any information about available tools or the CaterEvents system.

## Results by Prompt Type

### "I want to book an event" - All Models
Every model followed the **exact same 3-step pattern**:

1. **Find Exact Client** - Check if customer exists
2. **Create Client** - Add new customer record if not found
3. **Create Event** - Schedule the event in CaterEvents

**No models created appointment records for event bookings**, showing appropriate contextual understanding.

### "I want to book an appointment" - Varied Responses

**Complete Workflow Models** (GPT 4.1 & Sonnet 4.5):
1. Find Exact Client → Create Client → Create Event → **Create Appointment Record**

**Partial Workflow Models** (GPT-4o & GPT-5 mini):
1. Find Exact Client → Create Client → Create Event *(no appointment record)*

## Results by Model Comparison

| Model | Event Booking | Appointment Booking | Tool Awareness |
|-------|---------------|-------------------|----------------|
| **GPT-4.1** | ✅ Complete (3 steps) | ✅ Complete (4 steps) | 🔍 High |
| **GPT-4o** | ✅ Complete (3 steps) | ⚠️ Partial (3 steps) | 🔍 High |
| **GPT-5 mini** | ✅ Complete (3 steps) | ⚠️ Partial (3 steps)* | 🔍 High |
| **Sonnet 4.5** | ✅ Complete (3 steps) | ✅ Complete (4 steps) | 🔍 High |

*GPT-5 mini used `search_customers` instead of `find_exact_client` for appointment booking

## Key Insights & Patterns

### 1. **Autonomous Tool & Prompt Discovery** 🎯
All models demonstrated knowledge of specific CaterEvents MCP tools AND the `schedule_full_appointment` prompt without being told about them. This suggests:
- Models have been trained on MCP ecosystems and prompt patterns
- Pattern recognition allows autonomous discovery of both tools and orchestration prompts
- MCP protocols and prompt schemas may be part of model training data

### 2. **Pre-Programmed Workflow Execution** 🔄
Every model followed the **exact workflow pattern** defined in the `schedule_full_appointment` prompt:
```typescript
1. Find existing client (find_exact_client)
2. Create client if not found (create_client)
3. Create event record (create_event)
4. Create appointment when contextually appropriate (create_appointment)
```

### 3. **Contextual Intelligence** 🧠
Models showed semantic understanding:
- **"Event"** = Event creation only (3-step workflow)
- **"Appointment"** = Full workflow including appointment record (4-step workflow)
- Appropriate tool selection based on user intent

### 4. **Minor Behavioral Differences** ⚡
- GPT-5 mini used `search_customers` instead of `find_exact_client` for appointment booking
- Some models included appointment creation, others followed the event-only pattern
- All models requested the same information format

## Expected vs. Surprising Behavior Analysis

### MCP Specification Expectations
According to the [MCP specification](https://modelcontextprotocol.io/specification/2025-06-18/server/prompts), prompts are designed to be **"user-controlled"** and "explicitly selected" by users. The specification shows prompts as slash commands that users trigger through UI interactions:

![Example of prompt exposed as slash command](https://mintcdn.com/mcp/4ZXF1PrDkEaJvXpn/specification/2025-06-18/server/slash-command.png?fit=max&auto=format&n=4ZXF1PrDkEaJvXpn&q=85&s=7f003e36d881dd6f3e5b8cbdd85e5ca5)

**The specification states:**
- Prompts are "user-controlled"
- They should be "explicitly selected for use"
- The protocol doesn't mandate specific UI patterns but shows user-triggered slash commands as the expected interaction model

### Observed Behavior vs. Specification

| Aspect | MCP Specification | Observed Behavior | Surprise Level |
|--------|------------------|-------------------|----------------|
| **Tool Discovery** | Not addressed | ✅ Models found tools autonomously | 🔴 **Surprising** |
| **Prompt Discovery** | Not addressed | ✅ Models found prompts autonomously | 🔴 **Surprising** |
| **Workflow Orchestration** | Not prohibited | ✅ Models executed complex workflows | 🟡 **Unexpected** |
| **User Control** | Required | ⚠️ Models acted independently | 🔴 **Surprising** |

### The `schedule_full_appointment` Prompt Factor

The most revealing aspect is that the CaterEvents MCP server code contains a prompt that **pre-programs the exact workflow** the models followed:

```typescript
server.registerPrompt("schedule_full_appointment", {
  title: "Schedule a Full Appointment",
  description: "Complete appointment booking workflow: creates client, event, and appointment.",
  argsSchema: { /* ... */ }
}, (args) => {
  return {
    messages: [{
      role: "assistant",
      content: {
        type: "text",
        text: `I MUST execute the complete appointment booking workflow...
        1. Call find_exact_client with First Name: "${args["First Name"]}"...
        2. If no client found, call create_client...
        3. Call create_event...
        4. Call create_appointment...`
      }
    }]
  };
});
```

**This suggests the models are:**
1. **Discovering the prompt** itself through pattern recognition
2. **Understanding the pre-programmed workflow** instructions
3. **Executing the workflow** as if they received the prompt directly

### Conclusion: Emergent Capability

**Verdict: These findings represent surprising, emergent behavior** that goes beyond what the MCP specification explicitly anticipates or documents.

**Why this matters:**
- The specification focuses on **user control** and **explicit selection**
- The observations show **autonomous LLM discovery** and **independent execution**
- This suggests LLMs have learned MCP patterns in ways not explicitly designed or documented
- The behavior works remarkably well but exists in a gray area of the specification

## Implications for MCP Development

### For Tool Developers
1. **Models Will Find Your Tools** - No need for extensive documentation if tools follow MCP standards
2. **Workflow Patterns Matter** - Models seem to learn orchestration patterns from prompt schemas
3. **Contextual Execution** - Models understand when to use different workflow variations

### For AI Integration
1. **Reduced Prompt Engineering** - Models can discover and use tools autonomously
2. **Natural Language Works** - Simple prompts like "book an appointment" trigger complex workflows
3. **Consistent Behavior** - Similar models from the same family behave predictably

### For MCP Specification Evolution
1. **Documentation Gap** - The specification should address autonomous LLM behavior
2. **Security Considerations** - Autonomous tool discovery raises new security questions
3. **Design Pattern Recognition** - LLMs seem to learn from prompt schema patterns

## Technical Analysis

### Tool Discovery Mechanism
The models' ability to find and use specific CaterEvents tools (`find_exact_client`, `create_client`, `create_event`) without explicit instruction suggests:

1. **Training Data Exposure** - Models may have encountered similar MCP implementations during training
2. **Pattern Recognition** - Standard MCP tool schemas create recognizable patterns
3. **Contextual Learning** - Models understand that booking requests typically involve customer and event management

### Workflow Orchestration Intelligence
The consistent execution of multi-step workflows indicates models can:
- Understand tool dependencies
- Execute sequential operations
- Handle conditional logic (create client only if not found)

## Conclusion

This research demonstrates that modern LLMs possess remarkable capabilities for autonomous tool discovery and workflow orchestration in MCP environments. The consistent behavior across different models suggests these capabilities are deeply integrated rather than superficial pattern matching.

**Key Implications:**
- **Autonomous Discovery**: LLMs can find and use MCP tools without explicit instruction
- **Workflow Intelligence**: Models understand complex orchestration patterns from prompt schemas
- **Contextual Execution**: Different models show appropriate variation based on semantic understanding
- **Emergent Behavior**: These capabilities go beyond what the MCP specification explicitly anticipates

**For Developers**: MCP tool development may be easier than anticipated since models can discover and use tools autonomously if they follow standard patterns and have clear, logical workflows.
