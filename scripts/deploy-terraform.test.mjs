import assert from "node:assert/strict";
import test from "node:test";
import { deletedResources } from "./deploy-terraform.mjs";

const planOf = (...actions) => ({
  resource_changes: actions.map((a, i) => ({ address: `r.${i}`, change: { actions: a } })),
});

test("lists deletions and both orders of replacement", () => {
  const plan = planOf(["delete"], ["delete", "create"], ["create", "delete"]);
  assert.deepEqual(deletedResources(plan), ["r.0", "r.1", "r.2"]);
});

test("lets every other change through", () => {
  const plan = planOf(["no-op"], ["create"], ["update"], ["read"], ["forget"]);
  assert.deepEqual(deletedResources(plan), []);
  assert.deepEqual(deletedResources({}), []);
});
