import { z } from "zod";
import { SLUG_REGEX } from "./slug";

const RESERVED_SLUGS = new Set(["www", "api", "admin", "localhost", "health"]);

export const createProjectSchema = z.object({
  gitURL: z
    .string()
    .trim()
    .url("gitURL must be a valid URL")
    .refine(
      (url) => url.startsWith("https://") || url.startsWith("http://"),
      "gitURL must use http:// or https://"
    ),
  slug: z
    .string()
    .trim()
    .toLowerCase()
    .regex(
      SLUG_REGEX,
      "slug must be lowercase alphanumeric with optional hyphens (max 63 chars)"
    )
    .refine((value) => !RESERVED_SLUGS.has(value), "This slug is reserved")
    .optional(),
});

export const deploySchema = z.object({
  projectId: z.string().trim().uuid("projectId must be a valid UUID"),
});

export const deploymentIdParamSchema = z.object({
  deploymentId: z.string().trim().uuid("deploymentId must be a valid UUID"),
});

export const projectIdParamSchema = z.object({
  projectId: z.string().trim().uuid("projectId must be a valid UUID"),
});

export const rollbackSchema = z.object({
  deploymentId: z.string().trim().uuid("deploymentId must be a valid UUID"),
});
