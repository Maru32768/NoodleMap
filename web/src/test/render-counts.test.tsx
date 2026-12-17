import {
  assertMounted,
  expectZeroRenders,
  installRenderProbe,
  measureRenders,
} from "@/test/render-counts.ts";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { memo, useState } from "react";
import { describe, expect, it } from "vitest";

function StaticChild() {
  return <span>static</span>;
}

const KeyedRow = memo(function KeyedRow({
  label,
  active,
}: {
  label: string;
  active: boolean;
}) {
  return <li data-active={active}>{label}</li>;
});

function Harness() {
  const [count, setCount] = useState(0);
  const [selected, setSelected] = useState("a");
  return (
    <div>
      <button type="button" onClick={() => setCount((c) => c + 1)}>
        count:{count}
      </button>
      <button type="button" onClick={() => setSelected("b")}>
        select-b
      </button>
      <StaticChild />
      <ul>
        {["a", "b", "c"].map((id) => (
          <KeyedRow key={id} label={id} active={selected === id} />
        ))}
      </ul>
    </div>
  );
}

describe("render-counts probe", () => {
  it("tracks committed renders per component and by fiber key", async () => {
    installRenderProbe();
    const { container } = render(<Harness />);
    assertMounted(container, ["Harness", "StaticChild", "KeyedRow"]);

    const countReport = await measureRenders(() => {
      act(() => {
        fireEvent.click(screen.getByText("count:0"));
      });
    });
    expect(countReport.counts.Harness).toBe(1);
    expectZeroRenders(
      countReport,
      ["StaticChild", "KeyedRow"],
      "unrelated state change",
    );

    const selectReport = await measureRenders(() => {
      act(() => {
        fireEvent.click(screen.getByText("select-b"));
      });
    });
    expect(selectReport.counts.Harness).toBe(1);
    expect(Object.keys(selectReport.byKey.KeyedRow ?? {}).sort()).toEqual([
      "a",
      "b",
    ]);
    expect(selectReport.counts.KeyedRow).toBe(2);
    expectZeroRenders(selectReport, ["StaticChild"], "row selection change");
  });

  it("fails assertMounted when a watched component is absent", () => {
    installRenderProbe();
    const { container } = render(<StaticChild />);
    expect(() => assertMounted(container, ["DoesNotExist"])).toThrow();
  });
});
