const { z } = require("zod");

const inferDirectTenantDatabases = !process.env.MONGO_URI
  && !process.env.TENANT_MONGO_URI
  && Boolean(process.env.SUPER_ADMIN_MONGO_URI && process.env.CUSTOMER_DATABASE_ENCRYPTION_KEY);

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().positive().default(5000),
  CLIENT_URL: z.string().url().default("http://localhost:5173"),
  CUSTOMER_PANEL_URL: z.string().url().default("https://e-cart-client-gamma.vercel.app"),
  COMPANY_WEBSITE_URL: z.string().url().default("https://company-website-ruby-ten.vercel.app"),
  SUPER_ADMIN_PANEL_URL: z.string().url().optional(),
  MONGO_URI: z.string().optional(),
  SUPER_ADMIN_MONGO_URI: z.string().optional(),
  TENANT_MONGO_URI: z.string().optional(),
  DIRECT_TENANT_DATABASES: z.enum(["true", "false"])
    .default(inferDirectTenantDatabases ? "true" : "false")
    .transform((value) => value === "true"),
  CUSTOMER_DATABASE_ENCRYPTION_KEY: z.string().min(32).optional(),
  JWT_SECRET: z.string().min(16).default("development-secret-change-me"),
  JWT_EXPIRES_IN: z.string().default("7d"),
  RAZORPAY_KEY_ID: z.string().optional(),
  RAZORPAY_KEY_SECRET: z.string().optional(),
  RAZORPAY_WEBHOOK_SECRET: z.string().optional(),
  SMTP_HOST: z.string().optional(),
  SMTP_PORT: z.coerce.number().int().positive().default(587),
  SMTP_SECURE: z.string().optional(),
  SMTP_USER: z.string().optional(),
  SMTP_PASS: z.string().optional(),
  SMTP_FROM: z.string().optional(),
});

const parsedEnv = envSchema.safeParse(process.env);

if (!parsedEnv.success) {
  console.error("Invalid environment configuration:", parsedEnv.error.flatten().fieldErrors);
  process.exit(1);
}

module.exports = parsedEnv.data;
