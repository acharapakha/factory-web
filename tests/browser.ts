import { delimiter } from "node:path";
import { chromium } from "playwright-core";

export function openBrowser() {
  const executablePath = process.env.BOARD_CHROMIUM;
  if (!executablePath) return chromium.launch({ channel: "chrome" });
  const libraries = [process.env.BOARD_CHROMIUM_LIBS, process.env.LD_LIBRARY_PATH].filter(Boolean).join(delimiter);
  return chromium.launch({
    executablePath,
    args: ["--disable-gpu", "--no-proxy-server"],
    env: { ...process.env, LD_LIBRARY_PATH: libraries },
  });
}
