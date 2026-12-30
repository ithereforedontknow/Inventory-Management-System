const { z } = require("zod");

const idSchema = z.coerce.number().int().positive();

function isValidCalendarDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return (
    parsed.getUTCFullYear() === year &&
    parsed.getUTCMonth() === month - 1 &&
    parsed.getUTCDate() === day
  );
}

const dateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Date must be YYYY-MM-DD")
  .refine(isValidCalendarDate, "Date must be a valid calendar date");

const inventoryItemSchema = z
  .object({
    name: z.string().trim().min(1, "Name is required").max(255, "Name must be 255 characters or less"),
    price: z.coerce
      .number()
      .finite("Price must be a number")
      .min(0, "Price must be 0 or more")
      .max(99999999.99, "Price is too large"),
    count_beginning: z.coerce
      .number()
      .int("Beginning count must be a whole number")
      .min(0, "Beginning count must be 0 or more")
      .max(2147483647, "Beginning count is too large"),
    lead_time: z.coerce
      .number()
      .int("Lead time must be a whole number")
      .min(1, "Lead time must be between 1 and 365 days")
      .max(365, "Lead time must be between 1 and 365 days"),
  })
  .strict();

const transactionSchema = z
  .object({
    inventory_id: z.coerce.number().int().positive("Please select an inventory item"),
    transaction_type: z.enum(["Purchased", "Sold", "Adjustment"]),
    date: dateSchema,
    quantity: z.coerce
      .number()
      .int("Quantity must be a whole number")
      .min(1, "Quantity must be at least 1")
      .max(2147483647, "Quantity is too large"),
    invoice_number: z.string().trim().max(100, "Invoice number must be 100 characters or less").nullish(),
    notes: z.string().max(10000, "Notes are too long").nullish(),
    supplier_name: z.string().trim().max(255, "Supplier name must be 255 characters or less").nullish(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.transaction_type === "Purchased" && !value.supplier_name) {
      ctx.addIssue({
        code: "custom",
        path: ["supplier_name"],
        message: "Supplier name is required for purchases",
      });
    }
  });

const paginationSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(15),
});

const passwordSchema = z
  .string()
  .min(8, "Password must be at least 8 characters")
  .refine((value) => Buffer.byteLength(value, "utf8") <= 72, {
    message: "Password must be 72 bytes or fewer",
  });

const usernameSchema = z
  .string()
  .trim()
  .min(1, "Username is required")
  .max(50, "Username must be 50 characters or less")
  .regex(
    /^[a-zA-Z0-9_.-]+$/,
    "Username can only contain letters, numbers, underscores, hyphens, and dots",
  );

const roleSchema = z.enum(["admin", "manager", "viewer"]);

const createUserSchema = z
  .object({
    username: usernameSchema,
    password: passwordSchema,
    role: roleSchema,
  })
  .strict();

function fieldErrors(error) {
  const flattened = error.flatten();
  const errors = { ...flattened.fieldErrors };
  if (flattened.formErrors?.length) {
    errors._form = flattened.formErrors;
  }
  return errors;
}

function safeParseWithResponse(schema, input) {
  const parsed = schema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, errors: fieldErrors(parsed.error) };
  }
  return { ok: true, data: parsed.data };
}

module.exports = {
  createUserSchema,
  dateSchema,
  idSchema,
  inventoryItemSchema,
  isValidCalendarDate,
  paginationSchema,
  passwordSchema,
  roleSchema,
  safeParseWithResponse,
  transactionSchema,
};
