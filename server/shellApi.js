// Contract between the desktop app (desktop/main.ts, fixed per installer) and the editor code it
// runs (server/editor.js + the editor screens), which apps download from the website when it is
// newer. Raise it when server/editor.js changes in a way an installed app can't use (renamed or
// removed exports, different options). Apps only use downloads with their own SHELL_API, so after
// raising it, editors need a new installer to get further updates.
export const SHELL_API = 1;
