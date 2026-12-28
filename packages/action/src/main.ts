import { runAction } from "./action.js";

runAction().then(result => {
  process.exitCode = result.exitCode;
});
