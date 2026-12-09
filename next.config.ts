import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  serverExternalPackages: ["postgres", "mammoth", "officeparser"],
};

export default nextConfig;
