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
    execute: () => {
      const consent = document.querySelector("#consent");
      if (!consent.checked)
        return {
          status: "permission_required",
          message:
            "Ask the visitor to select Allow one comparison in Release guide before retrying. No partner contacted.",
        };
      consent.checked = false;
      return compare(null);
    },
  });
}
