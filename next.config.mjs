/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  experimental: {
    serverMinification: false,
    serverComponentsExternalPackages: [
      "pdf-parse",
      "mammoth",
      "jszip",
      "read-excel-file",
    ],
  },
};

export default nextConfig;
