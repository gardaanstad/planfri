/// <reference types="vite/client" />
declare module "virtual:client-manifest" {
  const manifest: Record<string, { file: string; css?: string[]; imports?: string[] }>;
  export default manifest;
}
