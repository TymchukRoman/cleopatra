1. Use omniroute (for free models access)

2. Use local models (ollama + qwen3:14b is installed)

3. Feature: Tools creator. Allows to quickly generate tools for simple tasks (eg data formatters, calculation pattern, validators). 

Example of usage:

- User needs a scripot that will efficiently remove all empty lines from large .csv file and he knows he will need it later.
- User opens "Tools" tab in cleopatra and click "Add tool".
- He describes it in the prompt (eg "generate a tool that will remove all records from .csv file where 'name' field is empty")
- Loading starts and spins while tool is generated.
- When done - new tool appears in the tools list. When user opens it it is generated content now.
- Tool UI is generated when during tool creation, this one should have a file input and "Start" button
- User uploads the .csv file and tool process it with the script written
- Result is saved somwhere

Note: AI is used only to create a tool, but when used, tool shouldnt use AI.

4. Feature: multi-agent work.

- User selects a project and spawn AI agents with different roles. (eg planner (default), coder, tested, reviewer, manager, roles should be preseted like skills)
- User give them a task in the project (for example "Add new export type - CSV")
- Planner agent starts with exploring repo and planning the workflow
- He see - there is already XLSX export present, so we should add CSV alongside with it.
- He generates an implementation plan - each step is marked with the agent responsible for it.
- Example plan:
"coder": Implement the feature using this approach .....
"reviewer": Review code for issues
"tester": Validates if the feature is working

After each step, agent calls the next agent, eg if reviewer found an issue he may call coder again, if not it calls tester

- After all steps are completed, user can see that all agents done on the Multi-agent work tab under the selected project

5. Main screen:

- I want to ger rid of the default looking dashboard.
- I want it to be like those tiktok jarvis apps - big brain on the screen center and panel opening when needed
- Navigations should be on rails/toolbars
- Since we creating "Cleopatra", I want to have some ancient egyptian vibes (symbols, colors, etc)

It should focus on big 1080x1920 screens, support for smaller is not required

6. Light and dark modes should be present

7. Auto model selection. When user starts anything that should use AI, system should pick the model to use by itself (only if auto is selected). By default, for decision, local models may be used. and then deside whenever it should use Sonnet, Haiku, Opus or local model for the task based on complexity and size

8. Quick links tab.

- The structurized list of links user added.
- User can add a link to the link just by inserting it.
- Creation form gives inputs for url and label.
- When user hit "Add" button, AI should parse the links and give it structurized data, eg category, service, icon, etc.
- While looking at the list, user should easily understand links and find what he needs effortlesly

Note: Should use "create-link-item" skill or something like this with small or local model

