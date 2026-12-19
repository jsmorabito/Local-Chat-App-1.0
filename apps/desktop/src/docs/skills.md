---
title: Skills
section: Using Interfacer
order: 52
icon: sparkles
parent: agent-folder
summary: Folders with a SKILL.md that tell the assistant how to do a kind of task.
---

A skill is a folder with a `SKILL.md` file, in the Agent Skills format. Interfacer looks for skills in each library, in `Skills/` (visible in Obsidian and usable by any model), `.agents/skills/` and `.claude/skills/`. When a name is in more than one place, the first folder wins.

The **Skills** page lists every skill with a short description and where it lives. The assistant is told which skills exist and reads one with the `read_skill` tool before it does the task the skill covers. A skill can have other files (reference notes, templates); the assistant reads those on demand.

Skills are read through the same path guard as everything else, so a skill cannot reach outside its library. A write to a `SKILL.md` always asks first.

**Settings › Skills** can add skills from a GitHub repository. It shows the `SKILL.md` for you to read before anything is installed.
