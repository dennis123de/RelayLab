import { compare } from "./app.js";
export function registerActions(actions) {
  actions.register({
    name: "compare_releases",
    effect: "read",
    description:
      "Run Harbor Tours in three isolated callers and return the release matrix with read receipts.",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
    execute: () => compare(null),
  });
}
