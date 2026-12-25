import assert from "node:assert/strict";
import test from "node:test";
import { deletedResources, isStaleRerun } from "./deploy-terraform.mjs";

const planOf = (...actions) => ({
  resource_changes: actions.map((a, i) => ({ address: `r.${i}`, change: { actions: a } })),
});

test("lists deletions and every kind of replacement", () => {
  const plan = planOf(["delete"], ["delete", "create"], ["create", "delete"], ["create", "forget"]);
  assert.deepEqual(deletedResources(plan), ["r.0", "r.1", "r.2", "r.3"]);
});

test("lets every other change through", () => {
  const plan = planOf(["no-op"], ["create"], ["update"], ["read"], ["forget"]);
  assert.deepEqual(deletedResources(plan), []);
  assert.deepEqual(deletedResources({}), []);
});

test("only a rerun of a commit that master has moved past is stale", () => {
  assert.equal(isStaleRerun("2", "old", "new"), true);
  assert.equal(isStaleRerun("2", "new", "new"), false);
  assert.equal(isStaleRerun("1", "old", "new"), false);
});
