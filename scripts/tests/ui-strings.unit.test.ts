import { expect, it } from "vitest";
import { uiStringIssues } from "../policy/ui-strings.js";

it.each([
  "<p>Hello</p>",
  '<input placeholder="Search"/>',
  '<button title={"Save"}/>',
  '<p>{"Hello"}</p>',
  "<p>{`Hello`}</p>",
  '<p>{ready ? "Ready" : t("loading")}</p>',
  '<p>{ready ? t("loading") : ("Ready")}</p>',
  "<p>{`Hello ${name}`}</p>",
  "<p>{`${name} hello`}</p>",
  '<Image alt="Picture"/>',
  '<p aria-label="Name"/>',
  '<p>{ready && "Hello"}</p>',
  '<p>{name || "Hello"}</p>',
  '<p>{name ?? "Hello"}</p>',
  '<p>{"Hello " + name}</p>',
  '<p>{["Hello", t("name")]}</p>',
  '<p>{`${"Hello"}`}</p>',
])("rejects visible literal %s", (source) => {
  expect(uiStringIssues(source)).toHaveLength(1);
});
it.each([
  "<p> \n </p>",
  '<input placeholder=""/>',
  '<p>{" "}</p>',
  "<p>{`${name}`}</p>",
  "<p>{`${name}${value}`}</p>",
  '<p>{t("hello")}</p>',
  "<p>{amount}</p>",
  '<span className="hello" />',
  "<p>{/* comment */}</p>",
  '<input aria-label={t("name")} disabled />',
  '<button type={"button"}/>',
  '<p data-code={ready ? "a" : "b"}/>',
  '<p>{value === "data"}</p>',
  '<p>{value === "data" && t("hello")}</p>',
])("accepts translated text or non-text syntax %s", (source) => {
  expect(uiStringIssues(source)).toEqual([]);
});
