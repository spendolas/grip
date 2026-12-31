// THE SWITCH for everything that uses a Figma token: comments, replies, library search, the figma-token command.
//
// Off for everybody. A token in a file can be read by any agent that can run commands as the user, and there is no safe
// answer to that yet. While it is off, no token is accepted, stored or read (one that is there already is ignored), the
// tools do not exist for an agent, and nothing is sent to api.figma.com. `figma-token --remove` still deletes one.
//
// It is decided here, when Grip is built. No setting, argument or environment variable may open it, not even for tests:
// an agent could set those too. Tests that need the features run a copy of the compiled code with this one file changed
// (test/_with-token.mjs). test/figma-gate.mjs checks the shipped bundle, and scripts/package-release.mjs refuses to
// package a bundle in which this is not false.
export const TOKEN_FEATURES: boolean = false;
