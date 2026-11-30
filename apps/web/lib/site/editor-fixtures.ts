const fixtures = {
  "acoustic-voice-swap": {
    words: [
      {
        word: "Carry",
        start: 0.785,
        end: 1.295,
      },
      {
        word: "my",
        start: 1.569,
        end: 1.959,
      },
      {
        word: "voice",
        start: 2.354,
        end: 3.014,
      },
    ],
    replacement: "song",
    steps: {
      transcribe: {
        state: "skipped",
        ms: 0,
      },
      align: {
        state: "completed",
        ms: 1,
      },
      rewrite: {
        state: "completed",
        ms: 1,
      },
      sing: {
        state: "completed",
        ms: 526,
      },
      mix: {
        state: "completed",
        ms: 177,
      },
    },
  },
  "club-tempo-lift": {
    words: [
      {
        word: "Lift",
        start: 0.775,
        end: 1.424,
      },
      {
        word: "the",
        start: 1.549,
        end: 1.899,
      },
      {
        word: "beat",
        start: 2.324,
        end: 2.814,
      },
    ],
    replacement: "bass",
    steps: {
      transcribe: {
        state: "skipped",
        ms: 0,
      },
      align: {
        state: "completed",
        ms: 1,
      },
      rewrite: {
        state: "completed",
        ms: 1,
      },
      sing: {
        state: "completed",
        ms: 336,
      },
      mix: {
        state: "completed",
        ms: 195,
      },
    },
  },
  "commuter-train-roast": {
    words: [
      {
        word: "Missed",
        start: 0.8,
        end: 1.449,
      },
      {
        word: "my",
        start: 1.6,
        end: 1.989,
      },
      {
        word: "train",
        start: 2.399,
        end: 3.009,
      },
    ],
    replacement: "stop",
    steps: {
      transcribe: {
        state: "skipped",
        ms: 0,
      },
      align: {
        state: "completed",
        ms: 1,
      },
      rewrite: {
        state: "completed",
        ms: 1,
      },
      sing: {
        state: "completed",
        ms: 322,
      },
      mix: {
        state: "completed",
        ms: 161,
      },
    },
  },
  "group-chat-ballad": {
    words: [
      {
        word: "Send",
        start: 0.72,
        end: 1.314,
      },
      {
        word: "one",
        start: 1.439,
        end: 1.974,
      },
      {
        word: "heart",
        start: 2.159,
        end: 2.673,
      },
    ],
    replacement: "note",
    steps: {
      transcribe: {
        state: "skipped",
        ms: 0,
      },
      align: {
        state: "completed",
        ms: 1,
      },
      rewrite: {
        state: "completed",
        ms: 1,
      },
      sing: {
        state: "completed",
        ms: 326,
      },
      mix: {
        state: "completed",
        ms: 148,
      },
    },
  },
  "indie-duet-take": {
    words: [
      {
        word: "Sing",
        start: 0.705,
        end: 1.285,
      },
      {
        word: "with",
        start: 1.41,
        end: 1.974,
      },
      {
        word: "me",
        start: 2.115,
        end: 2.505,
      },
    ],
    replacement: "us",
    steps: {
      transcribe: {
        state: "skipped",
        ms: 0,
      },
      align: {
        state: "completed",
        ms: 1,
      },
      rewrite: {
        state: "completed",
        ms: 1,
      },
      sing: {
        state: "completed",
        ms: 311,
      },
      mix: {
        state: "completed",
        ms: 151,
      },
    },
  },
  "kitchen-table-pantomime": {
    words: [
      {
        word: "Pass",
        start: 0.734,
        end: 1.294,
      },
      {
        word: "the",
        start: 1.469,
        end: 1.819,
      },
      {
        word: "salt",
        start: 2.203,
        end: 2.813,
      },
    ],
    replacement: "moon",
    steps: {
      transcribe: {
        state: "skipped",
        ms: 0,
      },
      align: {
        state: "completed",
        ms: 1,
      },
      rewrite: {
        state: "completed",
        ms: 1,
      },
      sing: {
        state: "completed",
        ms: 312,
      },
      mix: {
        state: "completed",
        ms: 202,
      },
    },
  },
  "late-night-lofi": {
    words: [
      {
        word: "Midnight",
        start: 0.778,
        end: 1.378,
      },
      {
        word: "feels",
        start: 1.557,
        end: 2.21,
      },
      {
        word: "slow",
        start: 2.335,
        end: 2.845,
      },
    ],
    replacement: "warm",
    steps: {
      transcribe: {
        state: "skipped",
        ms: 0,
      },
      align: {
        state: "completed",
        ms: 1,
      },
      rewrite: {
        state: "completed",
        ms: 1,
      },
      sing: {
        state: "completed",
        ms: 337,
      },
      mix: {
        state: "completed",
        ms: 160,
      },
    },
  },
  "office-monday-satire": {
    words: [
      {
        word: "Monday",
        start: 0.78,
        end: 1.309,
      },
      {
        word: "needs",
        start: 1.559,
        end: 2.184,
      },
      {
        word: "coffee",
        start: 2.339,
        end: 2.984,
      },
    ],
    replacement: "music",
    steps: {
      transcribe: {
        state: "skipped",
        ms: 0,
      },
      align: {
        state: "completed",
        ms: 1,
      },
      rewrite: {
        state: "completed",
        ms: 1,
      },
      sing: {
        state: "completed",
        ms: 330,
      },
      mix: {
        state: "completed",
        ms: 164,
      },
    },
  },
  "phonetic-chorus-twin": {
    words: [
      {
        word: "Catch",
        start: 0.755,
        end: 1.319,
      },
      {
        word: "that",
        start: 1.51,
        end: 1.964,
      },
      {
        word: "light",
        start: 2.264,
        end: 2.769,
      },
    ],
    replacement: "flight",
    steps: {
      transcribe: {
        state: "skipped",
        ms: 0,
      },
      align: {
        state: "completed",
        ms: 1,
      },
      rewrite: {
        state: "completed",
        ms: 1,
      },
      sing: {
        state: "completed",
        ms: 319,
      },
      mix: {
        state: "completed",
        ms: 183,
      },
    },
  },
  "piano-ballad-rework": {
    words: [
      {
        word: "Stay",
        start: 0.895,
        end: 1.454,
      },
      {
        word: "till",
        start: 1.789,
        end: 2.254,
      },
      {
        word: "dawn",
        start: 2.684,
        end: 3.213,
      },
    ],
    replacement: "spring",
    steps: {
      transcribe: {
        state: "skipped",
        ms: 0,
      },
      align: {
        state: "completed",
        ms: 1,
      },
      rewrite: {
        state: "completed",
        ms: 1,
      },
      sing: {
        state: "completed",
        ms: 316,
      },
      mix: {
        state: "completed",
        ms: 200,
      },
    },
  },
  "stadium-chant-echo": {
    words: [
      {
        word: "Raise",
        start: 0.824,
        end: 1.389,
      },
      {
        word: "your",
        start: 1.649,
        end: 2.143,
      },
      {
        word: "hands",
        start: 2.473,
        end: 3.172,
      },
    ],
    replacement: "voice",
    steps: {
      transcribe: {
        state: "skipped",
        ms: 0,
      },
      align: {
        state: "completed",
        ms: 1,
      },
      rewrite: {
        state: "completed",
        ms: 1,
      },
      sing: {
        state: "completed",
        ms: 323,
      },
      mix: {
        state: "completed",
        ms: 175,
      },
    },
  },
  "synthwave-chorus-cut": {
    words: [
      {
        word: "Neon",
        start: 0.765,
        end: 1.384,
      },
      {
        word: "lights",
        start: 1.529,
        end: 2.169,
      },
      {
        word: "glow",
        start: 2.294,
        end: 2.729,
      },
    ],
    replacement: "dance",
    steps: {
      transcribe: {
        state: "skipped",
        ms: 0,
      },
      align: {
        state: "completed",
        ms: 1,
      },
      rewrite: {
        state: "completed",
        ms: 1,
      },
      sing: {
        state: "completed",
        ms: 365,
      },
      mix: {
        state: "completed",
        ms: 179,
      },
    },
  },
} as const;

export default fixtures;
