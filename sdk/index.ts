export type Revision = "2e60b89" | "7c2644a" | "7d00d2b";
type Stage = "previous" | "update" | "rollback";
type Common = { version: 1; consent: boolean; callers: Revision[] };
export type Scenario = Common &
  (
    | {
        site: "harbor";
        action: "get_tours_state";
        releases: Record<Stage, "previous" | "rebuilt" | "missing-field">;
        expect: {
          field: "tours" | "pageFacts";
          minimum: number;
          stateChange: false;
        };
      }
    | {
        site: "inventory";
        action: "reserve_unit";
        releases: Record<Stage, "working" | "accepted-only">;
        expect: { field: "stock"; minimum: number; stateChange: true };
      }
  );
export function scenario<T extends Scenario>(value: T): T {
  return value;
}
export function withConsent<T extends Scenario>(input: T, consent: boolean): T {
  return { ...input, consent };
}
export function withCallers<T extends Scenario>(
  input: T,
  callers: Revision[],
): T {
  return { ...input, callers };
}
