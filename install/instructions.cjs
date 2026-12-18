'use strict';
const { DEFAULT_SETTINGS } = require('../hooks/settings.cjs');

const SECTION = /^<!-- agent-rules:(\w+) -->\n([\s\S]*?)^<!-- \/agent-rules:\1 -->\n/gm;

/** Keeps the AGENTS.md sections whose setting is on, drops the others, and removes the section markers. */
function renderInstructions(template, settings) {
  const rendered = template.replace(SECTION, (_, name, content) => {
    if (!Object.hasOwn(DEFAULT_SETTINGS, name)) {
      throw new Error(`AGENTS.md marks a section with unknown setting ${name}`);
    }
    return settings[name] ? content : '';
  });
  if (rendered.includes('<!-- agent-rules:') || rendered.includes('<!-- /agent-rules:')) {
    throw new Error('AGENTS.md has an unmatched section marker');
  }
  return rendered;
}

module.exports = { renderInstructions };
