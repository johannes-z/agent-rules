'use strict';

const RELEVANT_CHANGE = /^(feat|fix)(\([^)]*\))?!?: /;

function describeCommit({ sha, date }) {
  const time = date === null ? 'no longer in the repository' : `${date.slice(0, 16).replace('T', ' ')} UTC`;
  return `${sha.slice(0, 7)} (${time})`;
}

/** Describes an install from `from` to `to`; an upgrade lists the feat and fix commits among `subjects`. */
function describeInstall(from, to, subjects) {
  if (from === null) {
    return `Installed ${describeCommit(to)}`;
  }
  if (from.sha === to.sha) {
    return `Already at ${describeCommit(to)}`;
  }
  if (from.date !== null && to.date < from.date) {
    return `Downgraded from ${describeCommit(from)} to ${describeCommit(to)}`;
  }
  const changes = subjects.filter((subject) => RELEVANT_CHANGE.test(subject)).map((subject) => `\n  - ${subject}`);
  return `Upgraded from ${describeCommit(from)} to ${describeCommit(to)}${changes.join('')}`;
}

module.exports = { describeCommit, describeInstall };
