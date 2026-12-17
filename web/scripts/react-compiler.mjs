// Fails when React Compiler skips a new function or introduces a new silently
// pruned reactive scope (hook-split or always-invalidating). Run by `npm run check`.
import { globSync, readFileSync } from "node:fs";
import { analyzeFile, diffCountAllowlist } from "./react-compiler-check.mjs";

// Ratchet allowlist for pre-existing skipped functions (exact count per key):
// new skips fail check; fixed skips must be removed.
const SKIPPED_ALLOWLIST = new Map([
  [
    "src/components/ui/select.tsx::(BuildHIR::node.lowerReorderableExpression) Expression type `OptionalMemberExpression` cannot be safely reordered::>(function SelectContent(props, ref) {",
    1,
  ],
  [
    "src/features/admin/add-modal.tsx::(BuildHIR::lowerStatement) Handle TryStatement without a catch clause::export function AddModal({",
    1,
  ],
  [
    "src/features/admin/force-backup-button.tsx::(BuildHIR::lowerStatement) Handle TryStatement without a catch clause::export function ForceBackupButton({",
    1,
  ],
  [
    "src/features/auth/use-api-tokens.ts::(BuildHIR::lowerExpression) Handle get functions in ObjectExpression::export function useApiTokens() {",
    3,
  ],
  [
    "src/features/auth/use-auth.ts::(BuildHIR::lowerExpression) Handle get functions in ObjectExpression::export function useAuth() {",
    3,
  ],
  [
    "src/features/auth/use-sessions.ts::(BuildHIR::lowerExpression) Handle get functions in ObjectExpression::export function useSessions() {",
    3,
  ],
  [
    "src/features/map/map.tsx::Cannot access refs during render::forwardRef<MapHandle, Props>(function Map(",
    10,
  ],
  [
    "src/features/meal-records/api/use-meal-records.ts::(BuildHIR::lowerExpression) Handle get functions in ObjectExpression::export function useMealRecords(shopId: string | null) {",
    3,
  ],
  [
    "src/features/meal-records/meal-record-editor.tsx::(BuildHIR::lowerStatement) Handle TryStatement without a catch clause::export function MealRecordsAdmin({",
    1,
  ],
  [
    "src/features/meal-records/meal-record-form.tsx::(BuildHIR::lowerStatement) Handle TryStatement without a catch clause::export function MealRecordForm({",
    1,
  ],
  [
    "src/features/meal-records/meal-record-image-draft.ts::(BuildHIR::lowerExpression) Support UpdateExpression where argument is a global::export function useMealRecordImageDraft(images: readonly MealRecordImage[]) {",
    1,
  ],
  [
    "src/features/meal-records/meal-record-image-draft.ts::(BuildHIR::lowerExpression) Handle &&= operators in AssignmentExpression::export function useMealRecordImageDraft(images: readonly MealRecordImage[]) {",
    2,
  ],
  [
    "src/features/photo-import/use-photo-import.ts::(BuildHIR::lowerStatement) Handle TryStatement with a finalizer ('finally') clause::export function usePhotoImport(shops: readonly Shop[]) {",
    1,
  ],
  [
    "src/features/photo-import/use-thumbnail-url.ts::(BuildHIR::lowerExpression) Handle Import expressions::export function useThumbnail(file: File): Thumbnail | undefined {",
    1,
  ],
  [
    "src/features/shop-enrichment/shop-enrichment-modal.tsx::(BuildHIR::lowerStatement) Handle TryStatement without a catch clause::export function ShopEnrichmentModal({",
    1,
  ],
  [
    "src/features/shops/api/use-shops.ts::(BuildHIR::lowerExpression) Handle get functions in ObjectExpression::export function useShops(config?: SWRConfiguration<Shop[]>) {",
    3,
  ],
  [
    "src/features/shops/api/use-shops.ts::(BuildHIR::lowerExpression) Handle get functions in ObjectExpression::export function useTags(config?: SWRConfiguration<Tag[]>) {",
    2,
  ],
  [
    "src/features/shops/shop-edit-modal.tsx::(BuildHIR::lowerStatement) Handle TryStatement without a catch clause::export function ShopEditModal({",
    2,
  ],
]);

// Ratchet allowlist for pre-existing pruned scopes (exact count per key):
// new scopes fail check; fixed scopes must be removed.
const PRUNED_SCOPE_ALLOWLIST = new Map([
  [
    "src/components/ui/dialog.tsx::DialogRoot::FlattenScopesWithHooksOrUseHIR::const [ready, setReady] = React.useState(!open);",
    1,
  ],
  [
    "src/features/admin/admin-table.tsx::AdminTable::FlattenScopesWithHooksOrUseHIR::const tableRef = React.useRef<TableVirtuosoHandle>(null);",
    1,
  ],
  [
    'src/features/shops/business-hours-editor.tsx::BusinessHoursEditor::FlattenScopesWithHooksOrUseHIR::const today = dayjs().format("YYYY-MM-DD");',
    1,
  ],
  [
    'src/features/shops/business-hours-editor.tsx::BusinessHoursEditor::PruneAlwaysInvalidatingScopes::<Box display="flex" flexDirection="column" gap="10px">',
    1,
  ],
  [
    "src/utils/use-is-pc.ts::useIsPc::FlattenScopesWithHooksOrUseHIR::return useBreakpointValue({ base: false, md: true }) ?? false;",
    1,
  ],
]);

const files = globSync("src/**/*.{ts,tsx}")
  .map((f) => f.replaceAll("\\", "/"))
  .filter(
    (f) =>
      !f.endsWith(".test.ts") &&
      !f.endsWith(".test.tsx") &&
      !f.endsWith(".stories.tsx") &&
      !f.startsWith("src/generated/") &&
      !f.startsWith("src/test/"),
  )
  .sort();

const allSkipped = [];
const unexplained = [];
const allPruned = [];
let compiled = 0;

for (const file of files) {
  const analysis = analyzeFile(file, readFileSync(file, "utf8"));
  compiled += analysis.compiled;
  allSkipped.push(...analysis.skipped);
  unexplained.push(...analysis.unexplainedPruned);
  allPruned.push(...analysis.prunedScopes);
}

const skippedDiff = diffCountAllowlist(allSkipped, SKIPPED_ALLOWLIST);
const prunedDiff = diffCountAllowlist(allPruned, PRUNED_SCOPE_ALLOWLIST);

let failed = false;
if (skippedDiff.unexpected.length > 0) {
  const lines = skippedDiff.unexpected.map(
    (e) => `  ${e.file}:${e.line} ${e.reason}\n    key: ${e.key}`,
  );
  console.error(
    `React Compiler skipped ${skippedDiff.unexpected.length} new function(s):\n${lines.join("\n")}`,
  );
  failed = true;
}
if (skippedDiff.stale.length > 0) {
  const lines = skippedDiff.stale.map(
    (s) => `  ${s.key} (allowed=${s.allowed}, actual=${s.actual})`,
  );
  console.error(
    `Remove or update fixed SKIPPED_ALLOWLIST entry/entries in scripts/react-compiler.mjs:\n${lines.join("\n")}`,
  );
  failed = true;
}
if (unexplained.length > 0) {
  console.error(
    `React Compiler prunedMemoBlocks > 0 without debugLogIRs pruned-scope (check compiler upgrade):\n${unexplained.join("\n")}`,
  );
  failed = true;
}
if (prunedDiff.unexpected.length > 0) {
  const lines = prunedDiff.unexpected.map(
    (e) =>
      `  ${e.file}:${e.startLine}-${e.endLine} ${e.fnName} [${e.pass}] ${e.firstLine}\n    key: ${e.key}`,
  );
  console.error(
    `React Compiler silently pruned ${prunedDiff.unexpected.length} new reactive scope(s) (move hooks above computations or extract memoized helpers):\n${lines.join("\n")}`,
  );
  failed = true;
}
if (prunedDiff.stale.length > 0) {
  const lines = prunedDiff.stale.map(
    (s) => `  ${s.key} (allowed=${s.allowed}, actual=${s.actual})`,
  );
  console.error(
    `Remove or update fixed PRUNED_SCOPE_ALLOWLIST entry/entries in scripts/react-compiler.mjs:\n${lines.join("\n")}`,
  );
  failed = true;
}
if (failed) {
  process.exit(1);
}
console.log(
  `React Compiler: ${compiled} functions compiled, ${skippedDiff.matchedCount} allowlisted skips, ${prunedDiff.matchedCount} allowlisted pruned scopes`,
);
