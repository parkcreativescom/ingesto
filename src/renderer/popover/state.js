// Offload, a fork of ingesto (Copyright (C) 2026 Just Edit). Fork code Copyright (C) 2026 Park Creatives. GPL-3.0-or-later, see LICENSE.
//
// What the panel knows. One object, read by screens.js and written by the
// handlers in bindings.js and by the events from main.
'use strict';

const P = {
  screen: 'idle',      // idle | setup | running | done | settings
  back: 'idle',        // where Settings goes back to
  busy: false,         // an ingest runs (started here or in the full window)
  cards: [],           // mounted cards, from cards-current and the card events
  unread: {},          // by card path: the last reading could not read all of it, in words (logic.js unreadText, bindings.js keepUnread)
  prefs: null,         // offload-prefs (with operatorDefault)
  drive: null,         // main's last answer which folder the main copy goes to; null without a second choice
  pickRefused: '',     // Settings: why the folder just picked was not taken
  pickRow: '',         // and for which setting it was picked: said in that row
  appVersion: '',
  projects: [],        // projects-list
  su: null,            // the setup of one card, see newSetup()
  run: null,           // the offload in progress: { su, plan, state, started }
  open: [],            // the runs that are not over yet, their last reports included
  done: null,          // { results, summary, finish }; null as soon as it is not on hand any more
  waiting: [],         // paths of the cards that came in while a result was held: the first one's setup opens after Done
};

function newSetup(card) {
  return {
    card, facts: null, days: null, allDays: [],
    projectName: '', projectMode: 'new', projectExists: false, newName: '', newDate: '', newClient: '', newTitle: '', dateTouched: false, calMonth: '', calFocus: '',
    state: null, check: null,
    ticked: [], fileUnder: '', dayNo: 1, dayTouched: false, datePicked: false,
    hand: emptyHand(), // what the operator set by hand (logic.js workOut); the fields beside it are worked out
    today: '',
    cardRead: false,   // the card has given its dates, or no answer
    loaded: false,     // and the project has answered since: before that nothing below is known
    reading: true,     // the project's answer is not on screen yet: it was picked, named or is read again
    slow: false,       // and that takes long enough to be said (bindings.js beginReading)
    lit: false,        // Offload looks on (screens.js renderStartButton)
    fresh: false,      // that project was picked: its proposal's numbers are taken with its answer
    starting: false,   // Offload was pressed and its questions are not answered yet
    rev: 0,            // bumped by every change, so a press on Offload under way notices one
    media: 'camera', letter: 'A', letterSource: 'free', rollNo: 1, rollSource: 'M', reel: '', sameAs: '',
    onlyNew: false, dayAnchor: '',
    collision: null, cardGone: false, destMissing: '',
    refused: '',       // what the last press on Offload was refused for, until the next change or press
    projectTouched: false, // a project was picked or named: with auto-start the last project is not put in its place
    countdown: 0, countdownTimer: null,
    touched: false,    // something on the setup was pressed: no countdown begins any more
    rolloverRead: 4,   // the rollover the card's dates were read with
    damagedBefore: [], // what earlier offloads found on this card: [{ project, roll, n }]
    damageAsked: 0, damageTaken: 0,   // questions for it so far, and the one whose answer is on screen
    damagePrint: '',   // the card that answer was about
    walks: 0, walkTaken: 0,   // readings of the card asked for so far, and the latest one that said what could not be read
    readAgain: false,  // the card was read once more by itself, because a later reading found nothing wrong
    seq: 0,            // bumped by every reload, so a late answer of an older one is dropped
  };
}
