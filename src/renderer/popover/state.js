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
  prefs: null,         // offload-prefs (with operatorDefault)
  appVersion: '',
  projects: [],        // projects-list
  su: null,            // the setup of one card, see newSetup()
  run: null,           // the offload in progress: { su, plan, state, started }
  done: null,          // { results, summary, finish }
};

function newSetup(card) {
  return {
    card, facts: null, days: null, allDays: [],
    projectName: '', projectMode: 'new', projectExists: false, newName: '', newDate: '', newClient: '', newTitle: '', dateTouched: false, calMonth: '', calFocus: '',
    state: null, check: null,
    ticked: [], dayFor: {}, daysTouched: false, fileUnder: '', dayNo: 1, dayConflict: false, dayTouched: false, datePicked: false,
    media: 'camera', letter: 'A', letterSource: 'free', rollNo: 1, rollSource: 'M', reel: '',
    rollTouched: false, onlyNew: false, dayAnchor: '',
    collision: null, cardGone: false, destMissing: '',
    countdown: 0, countdownTimer: null, autoStarted: false,
    rolloverRead: 4,   // the rollover the card's dates were read with
    seq: 0,            // bumped by every reload, so a late answer of an older one is dropped
  };
}
