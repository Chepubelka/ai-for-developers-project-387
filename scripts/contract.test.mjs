import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { parse } from "yaml";

const openApi = parse(
  await readFile(new URL("../contract/openapi/openapi.yaml", import.meta.url), "utf8"),
);
const guestNamePattern = openApi.components.schemas.CreateBookingRequest.properties.name.pattern;
const meetingTypeNamePattern =
  openApi.components.schemas.CreateMeetingTypeRequest.properties.name.pattern;

test("meeting-type name contract matches Go strings.TrimSpace semantics", () => {
  const matches = new RegExp(meetingTypeNamePattern, "u");

  assert.doesNotMatch(
    "\u0085",
    matches,
    "NEL-only names must be rejected because Go strings.TrimSpace removes NEL",
  );
  assert.match("\u0085Call\u0085", matches, "nonblank names may be surrounded by NEL");
});

test("guest-name contract matches the server's trimmed name rules", () => {
  const matches = new RegExp(guestNamePattern, "u");
  const validNames = ["Иван Петров", "Jean-Luc", "O'Connor", ` \tЁ${"я".repeat(29)}\u0085`];
  const invalidNames = [
    "",
    " \t ",
    "Гость 123",
    "Иван  Петров",
    "Иван--Петров",
    "Иван_Петров",
    "\uFEFFИван\uFEFF",
    "А".repeat(31),
  ];

  for (const name of validNames) {
    assert.match(name, matches, `expected ${JSON.stringify(name)} to match the contract`);
  }
  for (const name of invalidNames) {
    assert.doesNotMatch(name, matches, `expected ${JSON.stringify(name)} to be rejected`);
  }
});
