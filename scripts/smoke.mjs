import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import net from "node:net";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { parse } from "yaml";

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const backendDirectory = resolve(projectRoot, "backend");
const probeServer = net.createServer();

function assertMatchesSchema(value, schema, document, path = "$") {
  if (schema.$ref) {
    const schemaName = schema.$ref.split("/").at(-1);
    const referencedSchema = document.components?.schemas?.[schemaName];
    assert.ok(referencedSchema, `Unresolved schema reference: ${schema.$ref}`);
    assertMatchesSchema(value, referencedSchema, document, path);
    return;
  }

  if (schema.type === "object") {
    assert.equal(typeof value, "object", `${path} must be an object`);
    assert.ok(value !== null && !Array.isArray(value), `${path} must be an object`);

    for (const requiredProperty of schema.required ?? []) {
      assert.ok(
        Object.hasOwn(value, requiredProperty),
        `${path}.${requiredProperty} is required by OpenAPI`,
      );
    }

    for (const [propertyName, propertySchema] of Object.entries(schema.properties ?? {})) {
      if (Object.hasOwn(value, propertyName)) {
        assertMatchesSchema(
          value[propertyName],
          propertySchema,
          document,
          `${path}.${propertyName}`,
        );
      }
    }

    if (schema.additionalProperties === false) {
      for (const propertyName of Object.keys(value)) {
        assert.ok(
          Object.hasOwn(schema.properties ?? {}, propertyName),
          `${path}.${propertyName} is not allowed by OpenAPI`,
        );
      }
    }
  } else if (schema.type === "string") {
    assert.equal(typeof value, "string", `${path} must be a string`);
  } else if (schema.type === "integer") {
    assert.ok(Number.isInteger(value), `${path} must be an integer`);
  } else if (schema.type === "number") {
    assert.equal(typeof value, "number", `${path} must be a number`);
  } else if (schema.type === "boolean") {
    assert.equal(typeof value, "boolean", `${path} must be a boolean`);
  } else if (schema.type === "array") {
    assert.ok(Array.isArray(value), `${path} must be an array`);
    if (schema.items) {
      value.forEach((item, index) =>
        assertMatchesSchema(item, schema.items, document, `${path}[${index}]`),
      );
    }
  }

  if (schema.enum) {
    assert.ok(schema.enum.includes(value), `${path} is not an allowed enum value`);
  }
}

function resolveSchema(schema, document) {
  if (!schema?.$ref) {
    return schema;
  }

  const schemaName = schema.$ref.split("/").at(-1);
  const referencedSchema = document.components?.schemas?.[schemaName];
  assert.ok(referencedSchema, `Unresolved schema reference: ${schema.$ref}`);
  return referencedSchema;
}

function assertTrimmedNameConstraints(schema, maxLength, description) {
  const nameSchema = resolveSchema(schema, openApiDocument);
  assert.equal(nameSchema.type, "string", `${description} must be a string`);
  assert.equal(
    nameSchema.maxLength,
    undefined,
    `${description} must limit the trimmed value, not the raw input`,
  );
  assert.ok(nameSchema.pattern, `${description} must reject whitespace-only input by pattern`);

  const pattern = new RegExp(nameSchema.pattern, "u");
  assert.ok(
    pattern.test(`  ${"A".repeat(maxLength)}  `),
    `${description} must allow a trimmed maximum`,
  );
  assert.ok(!pattern.test(""), `${description} must be required`);
  assert.ok(!pattern.test(" \t\n"), `${description} must reject whitespace-only input`);
  assert.ok(
    !pattern.test("\u0085"),
    `${description} must reject NEL-only input because the server trims it`,
  );
  assert.ok(
    pattern.test("\u0085A\u0085"),
    `${description} must allow nonblank input surrounded by NEL whitespace`,
  );
  assert.ok(
    !pattern.test("A".repeat(maxLength + 1)),
    `${description} must reject an overlong trimmed value`,
  );
}

function assertGuestNameConstraints(schema, description) {
  const nameSchema = resolveSchema(schema, openApiDocument);
  assert.equal(nameSchema.type, "string", `${description} must be a string`);
  assert.equal(
    nameSchema.maxLength,
    undefined,
    `${description} must limit the trimmed value, not the raw input`,
  );
  assert.ok(nameSchema.pattern, `${description} must define its allowed characters`);

  const pattern = new RegExp(nameSchema.pattern, "u");
  for (const name of ["Иван Петров", "Jean-Luc", "O'Connor", ` \tЁ${"я".repeat(29)}\u0085`]) {
    assert.ok(pattern.test(name), `${description} must allow ${JSON.stringify(name)}`);
  }
  for (const name of [
    "",
    " \t ",
    "Гость 123",
    "Иван  Петров",
    "Иван--Петров",
    "Иван_Петров",
    "\uFEFFИван\uFEFF",
    "А".repeat(31),
  ]) {
    assert.ok(!pattern.test(name), `${description} must reject ${JSON.stringify(name)}`);
  }
}

const openApiDocument = parse(
  await readFile(resolve(projectRoot, "contract/openapi/openapi.yaml"), "utf8"),
);
const healthOperation = openApiDocument.paths?.["/health"]?.get;
assert.ok(healthOperation, "OpenAPI contract must define GET /health");
const meetingTypesPath = "/api/admin/meeting-types";
const createMeetingTypeOperation = openApiDocument.paths?.[meetingTypesPath]?.post;
assert.equal(
  openApiDocument.paths?.[meetingTypesPath]?.get,
  undefined,
  "OpenAPI contract must not define unrequested GET /api/admin/meeting-types",
);
assert.ok(createMeetingTypeOperation, "OpenAPI contract must define POST /api/admin/meeting-types");
const adminBookingsPath = "/api/admin/bookings";
const listAdminBookingsOperation = openApiDocument.paths?.[adminBookingsPath]?.get;
assert.ok(listAdminBookingsOperation, "OpenAPI contract must define GET /api/admin/bookings");
const guestMeetingTypesPath = "/api/meeting-types";
const listGuestMeetingTypesOperation = openApiDocument.paths?.[guestMeetingTypesPath]?.get;
assert.ok(listGuestMeetingTypesOperation, "OpenAPI contract must define GET /api/meeting-types");
const availabilityPath = "/api/availability";
const getAvailabilityOperation = openApiDocument.paths?.[availabilityPath]?.get;
assert.ok(getAvailabilityOperation, "OpenAPI contract must define GET /api/availability");
const bookingsPath = "/api/bookings";
const createBookingOperation = openApiDocument.paths?.[bookingsPath]?.post;
assert.ok(createBookingOperation, "OpenAPI contract must define POST /api/bookings");
const createMeetingTypeRequestSchema =
  createMeetingTypeOperation.requestBody?.content?.["application/json"]?.schema;
const createBookingRequestSchema =
  createBookingOperation.requestBody?.content?.["application/json"]?.schema;
assert.ok(
  createMeetingTypeRequestSchema,
  "Meeting-type creation must define a JSON request schema",
);
assert.ok(createBookingRequestSchema, "Booking creation must define a JSON request schema");
assertTrimmedNameConstraints(
  resolveSchema(createMeetingTypeRequestSchema, openApiDocument).properties?.name,
  100,
  "Meeting-type name",
);
assertGuestNameConstraints(
  resolveSchema(createBookingRequestSchema, openApiDocument).properties?.name,
  "Booking name",
);

function jsonResponseSchema(operation, status, description) {
  const response = operation.responses?.[status];
  assert.ok(response, `${description} must define a ${status} response`);
  const [contentType, content] =
    Object.entries(response.content ?? {}).find(
      ([type]) => type === "application/json" || type.endsWith("+json"),
    ) ?? [];
  assert.ok(contentType && content, `${description} must return JSON for ${status}`);
  return { contentType, schema: content.schema };
}

const healthSuccess = jsonResponseSchema(healthOperation, "200", "GET /health");
const listAdminBookingsSuccess = jsonResponseSchema(
  listAdminBookingsOperation,
  "200",
  "GET /api/admin/bookings",
);
const listGuestMeetingTypesSuccess = jsonResponseSchema(
  listGuestMeetingTypesOperation,
  "200",
  "GET /api/meeting-types",
);
const createMeetingTypeSuccess = jsonResponseSchema(
  createMeetingTypeOperation,
  "201",
  "POST /api/admin/meeting-types",
);
const createMeetingTypeValidationError = jsonResponseSchema(
  createMeetingTypeOperation,
  "400",
  "POST /api/admin/meeting-types",
);
const createMeetingTypeConflict = jsonResponseSchema(
  createMeetingTypeOperation,
  "409",
  "POST /api/admin/meeting-types",
);
const getAvailabilitySuccess = jsonResponseSchema(
  getAvailabilityOperation,
  "200",
  "GET /api/availability",
);
const getAvailabilityValidationError = jsonResponseSchema(
  getAvailabilityOperation,
  "400",
  "GET /api/availability",
);
const getAvailabilityNotFound = jsonResponseSchema(
  getAvailabilityOperation,
  "404",
  "GET /api/availability",
);
const createBookingSuccess = jsonResponseSchema(
  createBookingOperation,
  "201",
  "POST /api/bookings",
);
const createBookingValidationError = jsonResponseSchema(
  createBookingOperation,
  "400",
  "POST /api/bookings",
);
const createBookingConflict = jsonResponseSchema(
  createBookingOperation,
  "409",
  "POST /api/bookings",
);

await new Promise((resolveListen, rejectListen) => {
  probeServer.once("error", rejectListen);
  probeServer.listen(0, "127.0.0.1", resolveListen);
});

const address = probeServer.address();
if (!address || typeof address === "string") {
  throw new Error("Could not allocate a port for the API smoke test");
}
await new Promise((resolveClose, rejectClose) => {
  probeServer.close((error) => (error ? rejectClose(error) : resolveClose()));
});

const server = spawn("go", ["run", "./cmd/api"], {
  cwd: backendDirectory,
  detached: process.platform !== "win32",
  env: { ...process.env, API_ADDR: `127.0.0.1:${address.port}` },
  stdio: ["ignore", "pipe", "pipe"],
});

let serverOutput = "";
server.stdout.setEncoding("utf8").on("data", (chunk) => {
  serverOutput += chunk;
});
server.stderr.setEncoding("utf8").on("data", (chunk) => {
  serverOutput += chunk;
});

const delay = (milliseconds) =>
  new Promise((resolveDelay) => setTimeout(resolveDelay, milliseconds));

try {
  let response;
  for (let attempt = 0; attempt < 80; attempt += 1) {
    if (server.exitCode !== null) {
      throw new Error(`API process exited with code ${server.exitCode}`);
    }

    try {
      response = await fetch(`http://127.0.0.1:${address.port}/health`, {
        signal: AbortSignal.timeout(1000),
      });
      break;
    } catch {
      await delay(250);
    }
  }

  assert.ok(response, "API did not start in time");
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type")?.split(";")[0], healthSuccess.contentType);
  assertMatchesSchema(await response.json(), healthSuccess.schema, openApiDocument);

  const emptyOwnerBookingsResponse = await fetch(
    `http://127.0.0.1:${address.port}${adminBookingsPath}`,
    { signal: AbortSignal.timeout(1000) },
  );
  assert.equal(emptyOwnerBookingsResponse.status, 200);
  const emptyOwnerBookings = await emptyOwnerBookingsResponse.json();
  assertMatchesSchema(emptyOwnerBookings, listAdminBookingsSuccess.schema, openApiDocument);
  assert.deepEqual(emptyOwnerBookings, []);

  const emptyGuestCatalogResponse = await fetch(
    `http://127.0.0.1:${address.port}${guestMeetingTypesPath}`,
    { signal: AbortSignal.timeout(1000) },
  );
  assert.equal(emptyGuestCatalogResponse.status, 200);
  const emptyGuestCatalog = await emptyGuestCatalogResponse.json();
  assertMatchesSchema(emptyGuestCatalog, listGuestMeetingTypesSuccess.schema, openApiDocument);
  assert.deepEqual(emptyGuestCatalog, []);

  const unrequestedAdminCatalogResponse = await fetch(
    `http://127.0.0.1:${address.port}${meetingTypesPath}`,
    { signal: AbortSignal.timeout(1000) },
  );
  assert.equal(unrequestedAdminCatalogResponse.status, 405);

  const createMeetingType = async (input) =>
    fetch(`http://127.0.0.1:${address.port}${meetingTypesPath}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
      signal: AbortSignal.timeout(1000),
    });
  const meetingTypeInput = {
    id: "smoke-call",
    name: "Smoke call",
    description: "Created by the API smoke test",
    durationMinutes: 30,
  };
  const nullDescription = { ...meetingTypeInput, description: null };
  assert.throws(
    () => assertMatchesSchema(nullDescription, createMeetingTypeRequestSchema, openApiDocument),
    /\$\.description must be a string/,
  );
  const nullDescriptionResponse = await createMeetingType(nullDescription);
  assert.equal(nullDescriptionResponse.status, 400, "OpenAPI does not allow a null description");
  assertMatchesSchema(
    await nullDescriptionResponse.json(),
    createMeetingTypeValidationError.schema,
    openApiDocument,
  );

  const createdResponse = await createMeetingType(meetingTypeInput);
  assert.equal(createdResponse.status, 201);
  assert.equal(
    createdResponse.headers.get("content-type")?.split(";")[0],
    createMeetingTypeSuccess.contentType,
  );
  assertMatchesSchema(
    await createdResponse.json(),
    createMeetingTypeSuccess.schema,
    openApiDocument,
  );

  const listResponse = await fetch(`http://127.0.0.1:${address.port}${guestMeetingTypesPath}`, {
    signal: AbortSignal.timeout(1000),
  });
  assert.equal(listResponse.status, 200);
  assert.equal(
    listResponse.headers.get("content-type")?.split(";")[0],
    listGuestMeetingTypesSuccess.contentType,
  );
  const listedMeetingTypes = await listResponse.json();
  assertMatchesSchema(listedMeetingTypes, listGuestMeetingTypesSuccess.schema, openApiDocument);
  assert.deepEqual(listedMeetingTypes, [meetingTypeInput]);

  const availabilityResponse = await fetch(
    `http://127.0.0.1:${address.port}${availabilityPath}?meetingTypeId=${meetingTypeInput.id}`,
    { signal: AbortSignal.timeout(1000) },
  );
  assert.equal(availabilityResponse.status, 200);
  const availability = await availabilityResponse.json();
  assertMatchesSchema(availability, getAvailabilitySuccess.schema, openApiDocument);
  assert.equal(availability.timeZone, "Europe/Moscow");
  assert.equal(availability.dates.length, 14);
  assert.ok(availability.dates.every((date) => /^\d{4}-\d{2}-\d{2}$/.test(date.date)));

  const missingMeetingTypeAvailability = await fetch(
    `http://127.0.0.1:${address.port}${availabilityPath}`,
    { signal: AbortSignal.timeout(1000) },
  );
  assert.equal(missingMeetingTypeAvailability.status, 400);
  assertMatchesSchema(
    await missingMeetingTypeAvailability.json(),
    getAvailabilityValidationError.schema,
    openApiDocument,
  );

  const unknownMeetingTypeAvailability = await fetch(
    `http://127.0.0.1:${address.port}${availabilityPath}?meetingTypeId=unknown`,
    { signal: AbortSignal.timeout(1000) },
  );
  assert.equal(unknownMeetingTypeAvailability.status, 404);
  assertMatchesSchema(
    await unknownMeetingTypeAvailability.json(),
    getAvailabilityNotFound.schema,
    openApiDocument,
  );

  const firstSlot = availability.dates.find((date) => date.slots.length > 0)?.slots[0];
  assert.ok(firstSlot, "availability must contain at least one slot for the booking smoke test");
  const bookingInput = {
    meetingTypeId: meetingTypeInput.id,
    startsAt: firstSlot.startsAt,
    name: "Smoke Guest",
    email: "smoke@example.com",
  };
  const createBooking = (body = JSON.stringify(bookingInput)) =>
    fetch(`http://127.0.0.1:${address.port}${bookingsPath}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
      signal: AbortSignal.timeout(1000),
    });
  const invalidBooking = await createBooking(JSON.stringify(bookingInput) + "{}");
  assert.equal(invalidBooking.status, 400, "A booking request must contain one JSON object");
  assertMatchesSchema(
    await invalidBooking.json(),
    createBookingValidationError.schema,
    openApiDocument,
  );

  const bookingResponse = await createBooking();
  assert.equal(bookingResponse.status, 201);
  const createdBooking = await bookingResponse.json();
  assertMatchesSchema(createdBooking, createBookingSuccess.schema, openApiDocument);

  const staleBookingResponse = await createBooking();
  assert.equal(staleBookingResponse.status, 409);
  const staleBooking = await staleBookingResponse.json();
  assertMatchesSchema(staleBooking, createBookingConflict.schema, openApiDocument);
  assert.equal(staleBooking.code, "slot_unavailable");

  const ownerBookingsResponse = await fetch(
    `http://127.0.0.1:${address.port}${adminBookingsPath}`,
    { signal: AbortSignal.timeout(1000) },
  );
  assert.equal(ownerBookingsResponse.status, 200);
  const ownerBookings = await ownerBookingsResponse.json();
  assertMatchesSchema(ownerBookings, listAdminBookingsSuccess.schema, openApiDocument);
  assert.deepEqual(ownerBookings, [createdBooking]);

  const duplicateResponse = await createMeetingType(meetingTypeInput);
  assert.equal(duplicateResponse.status, 409);
  assertMatchesSchema(
    await duplicateResponse.json(),
    createMeetingTypeConflict.schema,
    openApiDocument,
  );

  const invalidResponse = await createMeetingType({ ...meetingTypeInput, id: "Bad ID" });
  assert.equal(invalidResponse.status, 400);
  assertMatchesSchema(
    await invalidResponse.json(),
    createMeetingTypeValidationError.schema,
    openApiDocument,
  );

  console.log(
    "API smoke test passed: availability, meeting-type, booking, and owner-booking operations conform to generated OpenAPI.",
  );
} catch (error) {
  if (serverOutput) {
    process.stderr.write(serverOutput);
  }
  throw error;
} finally {
  if (server.pid && server.exitCode === null) {
    try {
      if (process.platform !== "win32") {
        process.kill(-server.pid, "SIGTERM");
      } else {
        server.kill("SIGTERM");
      }
    } catch {
      // The process may already have exited.
    }

    await Promise.race([once(server, "exit"), delay(1000)]);

    if (server.exitCode === null && process.platform !== "win32") {
      try {
        process.kill(-server.pid, "SIGKILL");
      } catch {
        // The process group may already have exited.
      }
    }
  }
}
