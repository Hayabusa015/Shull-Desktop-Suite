/* In the published app this file IS packages/rule-pack/build.mjs (see publish.json): the one copy of
 * the rule-pack builder, shared with File Butler and CI. Here, for tests and the local preview, it
 * points there. Never add code to this file. */
export * from '../../../packages/rule-pack/build.mjs';
