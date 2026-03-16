# mcp-ga4

MCP server for querying Google Analytics 4 (GA4) data. Works with Claude Code, Cursor, and any MCP client.

## Setup

### 1. Enable the GA4 Data API

Go to [Google Cloud Console](https://console.cloud.google.com/apis/library/analyticsdata.googleapis.com) and enable the **Google Analytics Data API** for your project.

### 2. Create a Service Account

1. Go to [IAM & Admin > Service Accounts](https://console.cloud.google.com/iam-admin/serviceaccounts)
2. Create a service account and download the JSON key
3. In Google Analytics Admin > Property Access Management, add the service account email as a **Viewer**

### 3. Get your GA4 Property ID

Find it in Google Analytics Admin > Property Settings. It's a numeric ID (e.g., `356544036`).

## Usage

### Claude Code / Cursor

Add to your `.mcp.json`:

```json
{
  "mcpServers": {
    "ga4": {
      "command": "node",
      "args": [
        "/path/to/mcp-ga4/index.js",
        "--property-id", "YOUR_GA4_PROPERTY_ID",
        "--key-file", "/path/to/service-account-key.json"
      ]
    }
  }
}
```

Or using env vars:

```json
{
  "mcpServers": {
    "ga4": {
      "command": "node",
      "args": ["/path/to/mcp-ga4/index.js"],
      "env": {
        "GA4_PROPERTY_ID": "YOUR_GA4_PROPERTY_ID",
        "GOOGLE_APPLICATION_CREDENTIALS": "/path/to/service-account-key.json"
      }
    }
  }
}
```

### Install dependencies

```bash
cd mcp-ga4
npm install
```

## Tools

### `run-report`

Run a GA4 report with any combination of dimensions, metrics, filters, and ordering.

```
dimensions: ["eventName", "date"]
metrics: ["eventCount", "totalUsers"]
startDate: "30daysAgo"
endDate: "today"
dimensionFilter: { fieldName: "eventName", operator: "CONTAINS", value: "purchase" }
orderBy: { field: "eventCount", type: "metric", desc: true }
limit: 100
```

Supports `dimensionFilterGroup` for AND/OR combinations of multiple filters.

### `run-funnel`

Simulate a conversion funnel by defining sequential event steps.

```
steps: [
  { name: "Sign Up", eventName: "sign_up" },
  { name: "First Purchase", eventName: "purchase" }
]
```

Returns user counts and step/overall conversion rates.

### `list-events`

List all tracked events with counts and unique users, sorted by volume.

### `get-metadata`

Discover all available dimensions, metrics, custom dimensions, and custom metrics for your GA4 property.

## Configuration

| Option | CLI Flag | Env Var | Required |
|--------|----------|---------|----------|
| GA4 Property ID | `--property-id` | `GA4_PROPERTY_ID` | Yes |
| Service Account Key | `--key-file` | `GOOGLE_APPLICATION_CREDENTIALS` | Yes |

## License

MIT
