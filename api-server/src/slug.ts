import crypto from "node:crypto";

const ADJECTIVES = [
  "amber",
  "brisk",
  "calm",
  "crisp",
  "dawn",
  "ember",
  "fleet",
  "frost",
  "golden",
  "harbor",
  "lumen",
  "mint",
  "nova",
  "pine",
  "prism",
  "quiet",
  "rapid",
  "silver",
  "solar",
  "spark",
  "swift",
  "terra",
  "vivid",
  "zephyr",
];

const NOUNS = [
  "beacon",
  "bridge",
  "cedar",
  "cloud",
  "comet",
  "delta",
  "field",
  "forge",
  "grove",
  "haven",
  "horizon",
  "launch",
  "maple",
  "meadow",
  "orbit",
  "peak",
  "pulse",
  "ridge",
  "river",
  "signal",
  "stone",
  "stream",
  "tower",
  "vector",
];

export const SLUG_REGEX = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

export function generateRandomSlug(): string {
  const adjective = ADJECTIVES[crypto.randomInt(ADJECTIVES.length)];
  const noun = NOUNS[crypto.randomInt(NOUNS.length)];
  const suffix = crypto.randomBytes(2).toString("hex");
  return `${adjective}-${noun}-${suffix}`;
}

export function deriveProjectNameFromGitUrl(gitURL: string): string {
  const cleaned = gitURL.trim().replace(/\/+$/, "").replace(/\.git$/i, "");
  const segments = cleaned.split("/").filter(Boolean);
  return segments[segments.length - 1] || "react-app";
}
