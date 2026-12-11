/* oxlint-disable t3code/no-untranslated-copy -- personal fork extension UI does not edit shared translation catalogs */
import { useNavigate } from "@tanstack/react-router";
import { BookMarkedIcon } from "lucide-react";

import { SharedTooltipTrigger } from "../components/ui/shared-tooltip";
import { SidebarMenuButton, SidebarMenuItem, useSidebarMobile } from "../components/ui/sidebar";

/** Single sidebar navigation slot for personal modular extensions. */
export function PersonalNavItems() {
  const navigate = useNavigate();
  const { isMobile, setOpenMobile } = useSidebarMobile();

  const handleSkillsClick = () => {
    if (isMobile) {
      setOpenMobile(false);
    }
    void navigate({ to: "/skills" });
  };

  return (
    <SidebarMenuItem className="shrink-0">
      <SharedTooltipTrigger
        render={
          <SidebarMenuButton aria-label="Agents & Skills" onClick={handleSkillsClick} size="icon">
            <BookMarkedIcon />
          </SidebarMenuButton>
        }
        label="Agents & Skills"
      />
    </SidebarMenuItem>
  );
}
