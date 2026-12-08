import type { ViewerProps } from "@/core/types";
import { LottieViewer } from "./LottieViewer";
import { PsdViewer } from "./PsdViewer";
import { SvgViewer } from "./SvgViewer";
import { TextureViewer } from "./TextureViewer";

export default function GraphicsViewer(props: ViewerProps) {
  const ext = props.file.ext.toLowerCase();
  if (ext === "psd" || ext === "psb") return <PsdViewer {...props} />;
  if (ext === "svg") return <SvgViewer {...props} />;
  if (ext === "lottie") return <LottieViewer {...props} />;
  return <TextureViewer {...props} />;
}
