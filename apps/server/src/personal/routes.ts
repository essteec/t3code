import * as Layer from "effect/Layer";

import * as PersonalAgentsHttp from "./agents/http.ts";
import * as PersonalSkillsHttp from "./skills/http.ts";

// Single aggregation layer for all personal HTTP routes so upstream server.ts needs only one hook.
export const layer = Layer.mergeAll(PersonalSkillsHttp.layer, PersonalAgentsHttp.layer);
