import Ajv from "ajv";
import { readFileSync } from "node:fs";
const check = new Ajv().compile(
  JSON.parse(readFileSync(new URL("./scenario.schema.json", import.meta.url))),
);
export function validate(s) {
  if (!check(s))
    throw Error("Invalid scenario " + check.errors[0].instancePath);
  const stock = s.site === "inventory";
  if (
    stock !== (s.action === "reserve_unit") ||
    stock !== s.expect.stateChange ||
    stock !== (s.expect.field === "stock") ||
    Object.values(s.releases).some(
      (r) => stock !== ["working", "accepted-only"].includes(r),
    )
  )
    throw Error("Mismatched site, action, expectation or release");
  return s;
}
