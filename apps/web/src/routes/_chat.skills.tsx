import { createFileRoute } from "@tanstack/react-router";

import { SkillsPage } from "../personal/skills/SkillsPage";

export const Route = createFileRoute("/_chat/skills")({
  component: SkillsPage,
});
