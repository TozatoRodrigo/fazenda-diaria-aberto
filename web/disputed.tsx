import { words } from "./disputed.text.js";
import { measure } from "./numbers.js";

/** O laticínio e a fazenda ainda não concordaram sobre estes litros. “0” é diferença já resolvida. */
export const Disputed = ({ litres }: { litres: string | undefined }) =>
  litres !== undefined &&
  /[1-9]/.test(litres) && <p className="callout">{words().note(measure(litres, "litre"))}</p>;
