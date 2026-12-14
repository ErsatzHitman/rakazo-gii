import { preview } from "vite";

const server = await preview({
  preview: { host: "127.0.0.1", port: Number(process.env.WEB_PORT), strictPort: true },
});
process.on("disconnect", () => server.close());
process.send("ready");
