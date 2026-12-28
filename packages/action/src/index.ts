export const ACTION_PACKAGE_NAME = "@wrt-build-doctor/action";

export { runAction, type ActionIo, type ActionOutputs, type ActionResult } from "./action.js";
export { parseActionInputs, type ActionInputs } from "./inputs.js";
export * from "./github.js";
