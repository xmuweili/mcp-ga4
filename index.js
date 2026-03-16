#!/usr/bin/env node

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { BetaAnalyticsDataClient } from "@google-analytics/data";
import { z } from "zod";

// --- Configuration ---
// Property ID: set via GA4_PROPERTY_ID env var or --property-id CLI arg
// Credentials: set via GOOGLE_APPLICATION_CREDENTIALS env var or --key-file CLI arg

function parseArgs() {
  const args = process.argv.slice(2);
  const config = {};
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--property-id" && args[i + 1]) {
      config.propertyId = args[++i];
    } else if (args[i] === "--key-file" && args[i + 1]) {
      config.keyFile = args[++i];
    }
  }
  return config;
}

const cliArgs = parseArgs();
const PROPERTY_ID = cliArgs.propertyId || process.env.GA4_PROPERTY_ID;
const KEY_FILE = cliArgs.keyFile || process.env.GOOGLE_APPLICATION_CREDENTIALS;

if (!PROPERTY_ID) {
  console.error(
    "Error: GA4 property ID required. Set GA4_PROPERTY_ID env var or pass --property-id <id>"
  );
  process.exit(1);
}

if (!KEY_FILE) {
  console.error(
    "Error: Google service account key required. Set GOOGLE_APPLICATION_CREDENTIALS env var or pass --key-file <path>"
  );
  process.exit(1);
}

const analyticsClient = new BetaAnalyticsDataClient({
  keyFilename: KEY_FILE,
});

const server = new McpServer({
  name: "mcp-ga4",
  version: "1.0.0",
});

// --- Tool: Run Report ---
server.tool(
  "run-report",
  `Run a Google Analytics 4 report. Returns rows of dimensions and metrics.

Common dimensions: eventName, date, platform, deviceCategory, country, city,
  sessionSource, sessionMedium, operatingSystem, appVersion, screenResolution,
  unifiedScreenName, firstUserSource, firstUserMedium

Common metrics: eventCount, totalUsers, newUsers, activeUsers, sessions,
  screenPageViews, conversions, eventValue, averageSessionDuration,
  engagedSessions, engagementRate

Date formats: YYYY-MM-DD, yesterday, today, 30daysAgo, 7daysAgo

Custom dimensions: use "customEvent:<name>" or "customUser:<name>" format.
Use get-metadata to discover available custom dimensions/metrics.`,
  {
    dimensions: z
      .array(z.string())
      .describe("GA4 dimension names, e.g. ['eventName', 'date']"),
    metrics: z
      .array(z.string())
      .describe("GA4 metric names, e.g. ['eventCount', 'totalUsers']"),
    startDate: z
      .string()
      .default("30daysAgo")
      .describe("Start date: YYYY-MM-DD or relative like 30daysAgo"),
    endDate: z
      .string()
      .default("today")
      .describe("End date: YYYY-MM-DD or relative like today"),
    dimensionFilter: z
      .object({
        fieldName: z.string(),
        operator: z
          .enum(["EXACT", "BEGINS_WITH", "ENDS_WITH", "CONTAINS", "REGEXP"])
          .default("EXACT"),
        value: z.string(),
      })
      .optional()
      .describe("Optional filter on a single dimension"),
    dimensionFilterGroup: z
      .object({
        type: z.enum(["AND", "OR"]).default("AND"),
        filters: z.array(
          z.object({
            fieldName: z.string(),
            operator: z
              .enum([
                "EXACT",
                "BEGINS_WITH",
                "ENDS_WITH",
                "CONTAINS",
                "REGEXP",
              ])
              .default("EXACT"),
            value: z.string(),
          })
        ),
      })
      .optional()
      .describe("Optional group of dimension filters combined with AND/OR"),
    orderBy: z
      .object({
        field: z.string(),
        type: z.enum(["dimension", "metric"]).default("metric"),
        desc: z.boolean().default(true),
      })
      .optional()
      .describe("Optional ordering"),
    limit: z
      .number()
      .default(100)
      .describe("Max rows to return (default 100)"),
  },
  async ({
    dimensions,
    metrics,
    startDate,
    endDate,
    dimensionFilter,
    dimensionFilterGroup,
    orderBy,
    limit,
  }) => {
    const request = {
      property: `properties/${PROPERTY_ID}`,
      dimensions: dimensions.map((d) => ({ name: d })),
      metrics: metrics.map((m) => ({ name: m })),
      dateRanges: [{ startDate, endDate }],
      limit,
    };

    if (dimensionFilterGroup) {
      request.dimensionFilter = {
        [dimensionFilterGroup.type === "OR" ? "orGroup" : "andGroup"]: {
          expressions: dimensionFilterGroup.filters.map((f) => ({
            filter: {
              fieldName: f.fieldName,
              stringFilter: {
                matchType: f.operator,
                value: f.value,
              },
            },
          })),
        },
      };
    } else if (dimensionFilter) {
      request.dimensionFilter = {
        filter: {
          fieldName: dimensionFilter.fieldName,
          stringFilter: {
            matchType: dimensionFilter.operator,
            value: dimensionFilter.value,
          },
        },
      };
    }

    if (orderBy) {
      const orderSpec = {};
      if (orderBy.type === "metric") {
        orderSpec.metric = { metricName: orderBy.field };
      } else {
        orderSpec.dimension = { dimensionName: orderBy.field };
      }
      orderSpec.desc = orderBy.desc;
      request.orderBys = [orderSpec];
    }

    const [response] = await analyticsClient.runReport(request);

    const headers = {
      dimensions: response.dimensionHeaders?.map((h) => h.name) || [],
      metrics: response.metricHeaders?.map((h) => h.name) || [],
    };

    const rows = (response.rows || []).map((row) => ({
      dimensions: Object.fromEntries(
        headers.dimensions.map((name, i) => [
          name,
          row.dimensionValues[i].value,
        ])
      ),
      metrics: Object.fromEntries(
        headers.metrics.map((name, i) => [name, row.metricValues[i].value])
      ),
    }));

    return {
      content: [
        {
          type: "text",
          text: JSON.stringify(
            { rowCount: response.rowCount, rows },
            null,
            2
          ),
        },
      ],
    };
  }
);

// --- Tool: Run Funnel ---
server.tool(
  "run-funnel",
  `Run a GA4 funnel report. Define steps as sequential events to measure conversion.
Each step needs an eventName. Returns user counts and conversion rates between steps.
Note: This simulates a funnel by querying each event's unique users independently —
it does not enforce strict sequential ordering like a true cohort funnel.`,
  {
    steps: z
      .array(
        z.object({
          name: z.string().describe("Display name for this step"),
          eventName: z.string().describe("GA4 event name"),
        })
      )
      .min(2)
      .describe("Funnel steps in order (min 2)"),
    startDate: z.string().default("30daysAgo"),
    endDate: z.string().default("today"),
  },
  async ({ steps, startDate, endDate }) => {
    const results = [];

    for (const step of steps) {
      const [response] = await analyticsClient.runReport({
        property: `properties/${PROPERTY_ID}`,
        dimensions: [{ name: "eventName" }],
        metrics: [{ name: "eventCount" }, { name: "totalUsers" }],
        dateRanges: [{ startDate, endDate }],
        dimensionFilter: {
          filter: {
            fieldName: "eventName",
            stringFilter: {
              matchType: "EXACT",
              value: step.eventName,
            },
          },
        },
      });

      const row = response.rows?.[0];
      results.push({
        step: step.name,
        eventName: step.eventName,
        eventCount: row ? parseInt(row.metricValues[0].value) : 0,
        uniqueUsers: row ? parseInt(row.metricValues[1].value) : 0,
      });
    }

    const funnel = results.map((step, i) => ({
      ...step,
      overallConversion:
        i === 0
          ? "100%"
          : results[0].uniqueUsers > 0
            ? (
                (step.uniqueUsers / results[0].uniqueUsers) *
                100
              ).toFixed(1) + "%"
            : "0%",
      stepConversion:
        i === 0
          ? "100%"
          : results[i - 1].uniqueUsers > 0
            ? (
                (step.uniqueUsers / results[i - 1].uniqueUsers) *
                100
              ).toFixed(1) + "%"
            : "0%",
    }));

    return {
      content: [
        {
          type: "text",
          text: JSON.stringify(funnel, null, 2),
        },
      ],
    };
  }
);

// --- Tool: List Events ---
server.tool(
  "list-events",
  "List all event names tracked in GA4 with their counts and unique users for the given date range.",
  {
    startDate: z.string().default("30daysAgo"),
    endDate: z.string().default("today"),
    limit: z.number().default(200),
  },
  async ({ startDate, endDate, limit }) => {
    const [response] = await analyticsClient.runReport({
      property: `properties/${PROPERTY_ID}`,
      dimensions: [{ name: "eventName" }],
      metrics: [{ name: "eventCount" }, { name: "totalUsers" }],
      dateRanges: [{ startDate, endDate }],
      orderBys: [{ metric: { metricName: "eventCount" }, desc: true }],
      limit,
    });

    const events = (response.rows || []).map((row) => ({
      eventName: row.dimensionValues[0].value,
      eventCount: parseInt(row.metricValues[0].value),
      uniqueUsers: parseInt(row.metricValues[1].value),
    }));

    return {
      content: [
        {
          type: "text",
          text: JSON.stringify(events, null, 2),
        },
      ],
    };
  }
);

// --- Tool: Get Metadata ---
server.tool(
  "get-metadata",
  "Get available dimensions and metrics for the GA4 property, including custom event/user dimensions and metrics.",
  {},
  async () => {
    const [metadata] = await analyticsClient.getMetadata({
      name: `properties/${PROPERTY_ID}/metadata`,
    });

    const dimensions = metadata.dimensions
      .filter(
        (d) =>
          !d.apiName.startsWith("customUser:") &&
          !d.apiName.startsWith("customEvent:")
      )
      .slice(0, 80)
      .map((d) => ({ name: d.apiName, description: d.uiName }));

    const metrics = metadata.metrics
      .filter(
        (m) =>
          !m.apiName.startsWith("customUser:") &&
          !m.apiName.startsWith("customEvent:")
      )
      .slice(0, 80)
      .map((m) => ({ name: m.apiName, description: m.uiName }));

    const customDimensions = metadata.dimensions
      .filter(
        (d) =>
          d.apiName.startsWith("customEvent:") ||
          d.apiName.startsWith("customUser:")
      )
      .map((d) => ({ name: d.apiName, description: d.uiName }));

    const customMetrics = metadata.metrics
      .filter(
        (m) =>
          m.apiName.startsWith("customEvent:") ||
          m.apiName.startsWith("customUser:")
      )
      .map((m) => ({ name: m.apiName, description: m.uiName }));

    return {
      content: [
        {
          type: "text",
          text: JSON.stringify(
            { dimensions, metrics, customDimensions, customMetrics },
            null,
            2
          ),
        },
      ],
    };
  }
);

// --- Start server ---
const transport = new StdioServerTransport();
await server.connect(transport);
