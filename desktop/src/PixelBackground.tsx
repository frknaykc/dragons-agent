import { useEffect, useRef } from "react";
import { useStore } from "@nanostores/react";
import { customization } from "./appearance.js";
import { startPixelBackground } from "./pixel-background.js";
import "./pixel-background.css";

export function PixelBackground({ active = true }: { active?: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const { pixelMotion } = useStore(customization);
  useEffect(() => {
    if (active && canvas.current) return startPixelBackground(canvas.current, pixelMotion);
  }, [active, pixelMotion]);
  return <canvas ref={canvas} className="pixel-background" aria-hidden="true" />;
}
