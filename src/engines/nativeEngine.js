"use strict";
// Legacy import compatibility: the incomplete isomorphic-git writer was retired.
// id remains process so callers are never told this is an in-process engine.
module.exports = require('./processEngine');
