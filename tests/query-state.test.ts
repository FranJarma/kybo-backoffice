import { describe, expect, it } from "vitest";
import {
  patchQuery,
  queryEnum,
  queryInteger,
  queryString,
} from "@/lib/query-state";

describe("query codecs", () => {
  it("round trips strings and omits defaults without trimming user input", () => {
    const codec = queryString("initial");
    expect(codec.parse(null)).toBe("initial");
    expect(codec.parse(" ")).toBe(" ");
    expect(codec.serialize("initial")).toBeNull();
    expect(codec.serialize("")).toBe("");
    expect(queryString().serialize("")).toBeNull();
  });

  it("falls back on unknown enum values and takes the first duplicate", () => {
    const codec = queryEnum(["new", "history"], "new");
    expect(codec.parse(null)).toBe("new");
    expect(codec.parse("random")).toBe("new");
    expect(codec.parse("History")).toBe("new");
    expect(
      codec.parse(
        new URLSearchParams("selectedTab=history&selectedTab=new").get(
          "selectedTab",
        ),
      ),
    ).toBe("history");
    expect(codec.serialize("new")).toBeNull();
    expect(codec.serialize("history")).toBe("history");
  });

  it("accepts only bounded nonnegative safe integers and omits the default", () => {
    const codec = queryInteger(0, 100);
    for (const value of [
      null,
      "",
      "-1",
      "2.5",
      "2e1",
      " 2",
      "2x",
      "101",
      "Infinity",
      "9007199254740993",
    ]) {
      expect(codec.parse(value)).toBe(0);
    }
    expect(codec.parse("100")).toBe(100);
    expect(codec.parse("002")).toBe(2);
    expect(codec.serialize(0)).toBeNull();
    expect(codec.serialize(100)).toBe("100");
    expect(codec.serialize(101)).toBeNull();
    expect(codec.serialize(Number.NaN)).toBeNull();
    expect(queryInteger(7).parse("bad")).toBe(7);
    expect(queryInteger().parse("9007199254740993")).toBe(0);
  });
});

describe("patchQuery", () => {
  it("preserves unrelated values and duplicate keys, the hash, and deletes only owned keys", () => {
    const result = patchQuery(
      "?campaign=x&campaign=y&q=old&offset=5&account=12#anchor",
      {
        q: "a+b & c",
        offset: null,
      },
    );
    const url = new URL(`https://example.test/sales${result}`);
    expect(url.searchParams.getAll("campaign")).toEqual(["x", "y"]);
    expect(url.searchParams.get("q")).toBe("a+b & c");
    expect(url.searchParams.has("offset")).toBe(false);
    expect(url.searchParams.get("account")).toBe("12");
    expect(url.hash).toBe("#anchor");
  });

  it("consolidates owned duplicates, even if the first value is unchanged", () => {
    expect(patchQuery("?q=one&q=two&tag=one&tag=two", { q: "one" })).toBe(
      "?q=one&tag=one&tag=two",
    );
    expect(patchQuery("?q=one&q=two#anchor", { q: null })).toBe("#anchor");
    expect(patchQuery("?q=one", { q: null })).toBe("");
  });

  it("does not rewrite no-op queries or their original encoding", () => {
    expect(
      patchQuery("?q=a%20b&campaign=%2f#x", { q: "a b", absent: null }),
    ).toBe("?q=a%20b&campaign=%2f#x");
    expect(patchQuery("#anchor", { absent: null })).toBe("#anchor");
    expect(patchQuery("", {})).toBe("");
  });
});
