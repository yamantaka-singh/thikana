// Motion's DOM animation features (animate, exit, tap, hover, focus). Loaded
// only through LazyMotion's `() => import("./motionFeatures")` in App.tsx, so
// they land in their own chunk and never in the entry bundle.
import { domAnimation } from "motion/react";

export default domAnimation;
