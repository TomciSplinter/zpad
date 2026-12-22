/**
 * Program IDL in camelCase format in order to be used in JS/TS.
 *
 * Note that this is only a type helper and is not the actual IDL. The original
 * IDL can be found at `target/idl/zpad.json`.
 */
export type Zpad = {
  "address": "Dw4qKHmKvChfDSCKkK47JuKvL5NuSMoGsJrBzLRAdDRk",
  "metadata": {
    "name": "zpad",
    "version": "0.1.0",
    "spec": "0.1.0",
    "description": "zpad: 100 keys, one price in ZEC, filled in 24 hours or everyone is refunded"
  },
  "instructions": [
    {
      "name": "claim",
      "docs": [
        "Deliver a key holder's coins after launch: every key gets the same",
        "share. Anyone can pay to trigger it; coins always go to the key's owner."
      ],
      "discriminator": [
        62,
        198,
        214,
        193,
        213,
        159,
        108,
        210
      ],
      "accounts": [
        {
          "name": "payer",
          "writable": true,
          "signer": true
        },
        {
          "name": "owner",
          "docs": [
            "account's rent."
          ],
          "writable": true
        },
        {
          "name": "launch",
          "writable": true
        },
        {
          "name": "escrow"
        },
        {
          "name": "mint"
        },
        {
          "name": "vault",
          "writable": true
        },
        {
          "name": "ownerToken",
          "writable": true
        },
        {
          "name": "position",
          "writable": true
        },
        {
          "name": "tokenProgram"
        },
        {
          "name": "associatedTokenProgram"
        },
        {
          "name": "systemProgram"
        }
      ],
      "args": []
    },
    {
      "name": "createLaunch",
      "docs": [
        "Open a ceremony: create the coin, mint its whole supply into escrow,",
        "destroy the mint authority, and start the clock."
      ],
      "discriminator": [
        239,
        223,
        255,
        134,
        39,
        121,
        127,
        62
      ],
      "accounts": [
        {
          "name": "creator",
          "writable": true,
          "signer": true
        },
        {
          "name": "config"
        },
        {
          "name": "feeRecipient",
          "writable": true
        },
        {
          "name": "mint",
          "writable": true,
          "signer": true
        },
        {
          "name": "launch",
          "writable": true
        },
        {
          "name": "escrow",
          "writable": true
        },
        {
          "name": "vault",
          "writable": true
        },
        {
          "name": "quoteMint"
        },
        {
          "name": "quoteVault",
          "writable": true
        },
        {
          "name": "tokenProgram"
        },
        {
          "name": "quoteTokenProgram"
        },
        {
          "name": "associatedTokenProgram"
        },
        {
          "name": "systemProgram"
        }
      ],
      "args": [
        {
          "name": "name",
          "type": "string"
        },
        {
          "name": "symbol",
          "type": "string"
        },
        {
          "name": "uri",
          "type": "string"
        },
        {
          "name": "keyPrice",
          "type": "u64"
        }
      ]
    },
    {
      "name": "initializeConfig",
      "docs": [
        "One-time platform setup. Call this in the same transaction batch as",
        "the deploy: the first caller becomes admin. The ZEC token is fixed",
        "here and can never be changed."
      ],
      "discriminator": [
        208,
        127,
        21,
        1,
        194,
        190,
        196,
        70
      ],
      "accounts": [
        {
          "name": "admin",
          "writable": true,
          "signer": true
        },
        {
          "name": "config",
          "writable": true
        },
        {
          "name": "quoteMint",
          "docs": [
            "The ZEC token keys are paid in."
          ]
        },
        {
          "name": "systemProgram"
        }
      ],
      "args": [
        {
          "name": "terms",
          "type": {
            "defined": {
              "name": "terms"
            }
          }
        },
        {
          "name": "feeRecipient",
          "type": "pubkey"
        },
        {
          "name": "ammConfig",
          "type": "pubkey"
        }
      ]
    },
    {
      "name": "launchCoin",
      "docs": [
        "Launch a filled ceremony: seed a Raydium pool with the ZEC raised and",
        "the reserved coins at the key price, then burn the LP tokens so the",
        "liquidity is locked for good. Anyone can call this."
      ],
      "discriminator": [
        90,
        47,
        64,
        86,
        121,
        94,
        213,
        143
      ],
      "accounts": [
        {
          "name": "payer",
          "docs": [
            "Pays the transaction fee and, if needed, the fee wallet's ZEC account."
          ],
          "writable": true,
          "signer": true
        },
        {
          "name": "config"
        },
        {
          "name": "feeRecipient"
        },
        {
          "name": "feeQuote",
          "writable": true
        },
        {
          "name": "creator",
          "writable": true
        },
        {
          "name": "launch",
          "writable": true
        },
        {
          "name": "escrow",
          "writable": true
        },
        {
          "name": "mint",
          "writable": true
        },
        {
          "name": "quoteMint"
        },
        {
          "name": "vault",
          "writable": true
        },
        {
          "name": "quoteVault",
          "writable": true
        },
        {
          "name": "poolProgram"
        },
        {
          "name": "ammConfig"
        },
        {
          "name": "poolAuthority"
        },
        {
          "name": "poolState",
          "writable": true
        },
        {
          "name": "lpMint",
          "writable": true
        },
        {
          "name": "escrowLp",
          "docs": [
            "emptied by the burn."
          ],
          "writable": true
        },
        {
          "name": "poolVaultMint",
          "writable": true
        },
        {
          "name": "poolVaultQuote",
          "writable": true
        },
        {
          "name": "createPoolFee",
          "writable": true
        },
        {
          "name": "observationState",
          "writable": true
        },
        {
          "name": "tokenProgram"
        },
        {
          "name": "token2022Program"
        },
        {
          "name": "quoteTokenProgram"
        },
        {
          "name": "associatedTokenProgram"
        },
        {
          "name": "systemProgram"
        },
        {
          "name": "rent"
        }
      ],
      "args": []
    },
    {
      "name": "reclaimReserve",
      "docs": [
        "Give the creator's pool deposit back after a ceremony that did not",
        "launch. Anyone can trigger it; the SOL always goes to the creator."
      ],
      "discriminator": [
        92,
        20,
        31,
        101,
        16,
        80,
        240,
        43
      ],
      "accounts": [
        {
          "name": "payer",
          "signer": true
        },
        {
          "name": "creator",
          "writable": true
        },
        {
          "name": "launch",
          "writable": true
        },
        {
          "name": "escrow",
          "writable": true
        },
        {
          "name": "systemProgram"
        }
      ],
      "args": []
    },
    {
      "name": "refund",
      "docs": [
        "Return a key holder's ZEC in full. Open only when the ceremony did",
        "not fill in time, or filled but was not launched in the grace window.",
        "Anyone can pay to trigger it; the ZEC always goes to the key's owner."
      ],
      "discriminator": [
        2,
        96,
        183,
        251,
        63,
        208,
        46,
        46
      ],
      "accounts": [
        {
          "name": "payer",
          "writable": true,
          "signer": true
        },
        {
          "name": "owner",
          "docs": [
            "account's rent."
          ],
          "writable": true
        },
        {
          "name": "launch",
          "writable": true
        },
        {
          "name": "escrow"
        },
        {
          "name": "quoteMint"
        },
        {
          "name": "quoteVault",
          "writable": true
        },
        {
          "name": "ownerQuote",
          "writable": true
        },
        {
          "name": "position",
          "writable": true
        },
        {
          "name": "quoteTokenProgram"
        },
        {
          "name": "associatedTokenProgram"
        },
        {
          "name": "systemProgram"
        }
      ],
      "args": []
    },
    {
      "name": "takeKey",
      "docs": [
        "Take one key: pay the key price in ZEC into escrow."
      ],
      "discriminator": [
        32,
        171,
        48,
        148,
        40,
        4,
        169,
        45
      ],
      "accounts": [
        {
          "name": "buyer",
          "writable": true,
          "signer": true
        },
        {
          "name": "config"
        },
        {
          "name": "launch",
          "writable": true
        },
        {
          "name": "escrow"
        },
        {
          "name": "quoteMint"
        },
        {
          "name": "buyerQuote",
          "writable": true
        },
        {
          "name": "quoteVault",
          "writable": true
        },
        {
          "name": "position",
          "writable": true
        },
        {
          "name": "quoteTokenProgram"
        },
        {
          "name": "systemProgram"
        }
      ],
      "args": []
    },
    {
      "name": "updateConfig",
      "discriminator": [
        29,
        158,
        252,
        191,
        10,
        83,
        219,
        99
      ],
      "accounts": [
        {
          "name": "admin",
          "signer": true
        },
        {
          "name": "config",
          "writable": true
        }
      ],
      "args": [
        {
          "name": "update",
          "type": {
            "defined": {
              "name": "configUpdate"
            }
          }
        }
      ]
    }
  ],
  "accounts": [
    {
      "name": "config",
      "discriminator": [
        155,
        12,
        170,
        224,
        30,
        250,
        204,
        130
      ]
    },
    {
      "name": "launch",
      "discriminator": [
        144,
        51,
        51,
        163,
        206,
        85,
        213,
        38
      ]
    },
    {
      "name": "position",
      "discriminator": [
        170,
        188,
        143,
        228,
        122,
        64,
        247,
        208
      ]
    }
  ],
  "events": [
    {
      "name": "claimed",
      "discriminator": [
        217,
        192,
        123,
        72,
        108,
        150,
        248,
        33
      ]
    },
    {
      "name": "keyTaken",
      "discriminator": [
        87,
        23,
        150,
        208,
        238,
        223,
        211,
        145
      ]
    },
    {
      "name": "launchCreated",
      "discriminator": [
        59,
        38,
        190,
        230,
        33,
        34,
        89,
        20
      ]
    },
    {
      "name": "launched",
      "discriminator": [
        209,
        127,
        29,
        152,
        129,
        212,
        189,
        183
      ]
    },
    {
      "name": "refunded",
      "discriminator": [
        35,
        103,
        149,
        246,
        196,
        123,
        221,
        99
      ]
    }
  ],
  "errors": [
    {
      "code": 6000,
      "name": "unauthorized",
      "msg": "Only the admin can do this"
    },
    {
      "code": 6001,
      "name": "feeTooHigh",
      "msg": "Fee is above the hard cap"
    },
    {
      "code": 6002,
      "name": "invalidParams",
      "msg": "Invalid settings"
    },
    {
      "code": 6003,
      "name": "paused",
      "msg": "Paused: no new launches or keys; refunds stay open"
    },
    {
      "code": 6004,
      "name": "invalidMetadata",
      "msg": "Name, symbol or URI is too long or empty"
    },
    {
      "code": 6005,
      "name": "invalidKeyPrice",
      "msg": "Key price is outside the allowed range"
    },
    {
      "code": 6006,
      "name": "notOpen",
      "msg": "The ceremony is not open"
    },
    {
      "code": 6007,
      "name": "deadlinePassed",
      "msg": "The 24 hours are over"
    },
    {
      "code": 6008,
      "name": "noKeysLeft",
      "msg": "Every key is taken"
    },
    {
      "code": 6009,
      "name": "refundClosed",
      "msg": "Refunds open only if the ceremony does not fill in time"
    },
    {
      "code": 6010,
      "name": "notFilled",
      "msg": "The ceremony has not filled"
    },
    {
      "code": 6011,
      "name": "notLaunched",
      "msg": "The coin has not launched yet"
    },
    {
      "code": 6012,
      "name": "invalidPoolAccount",
      "msg": "Pool account does not match the configured pool program"
    },
    {
      "code": 6013,
      "name": "reserveReturned",
      "msg": "The pool deposit was already returned"
    },
    {
      "code": 6014,
      "name": "mathOverflow",
      "msg": "Math overflow"
    }
  ],
  "types": [
    {
      "name": "claimed",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "launch",
            "type": "pubkey"
          },
          {
            "name": "mint",
            "type": "pubkey"
          },
          {
            "name": "owner",
            "type": "pubkey"
          },
          {
            "name": "number",
            "type": "u16"
          },
          {
            "name": "tokens",
            "type": "u64"
          }
        ]
      }
    },
    {
      "name": "config",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "admin",
            "type": "pubkey"
          },
          {
            "name": "feeRecipient",
            "type": "pubkey"
          },
          {
            "name": "quoteMint",
            "docs": [
              "The ZEC token keys are paid in. Fixed for good at setup."
            ],
            "type": "pubkey"
          },
          {
            "name": "ammConfig",
            "docs": [
              "Raydium AmmConfig account (fee tier) pools are created under."
            ],
            "type": "pubkey"
          },
          {
            "name": "paused",
            "type": "bool"
          },
          {
            "name": "terms",
            "type": {
              "defined": {
                "name": "terms"
              }
            }
          },
          {
            "name": "bump",
            "type": "u8"
          }
        ]
      }
    },
    {
      "name": "configUpdate",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "terms",
            "type": {
              "option": {
                "defined": {
                  "name": "terms"
                }
              }
            }
          },
          {
            "name": "feeRecipient",
            "type": {
              "option": "pubkey"
            }
          },
          {
            "name": "ammConfig",
            "type": {
              "option": "pubkey"
            }
          },
          {
            "name": "paused",
            "type": {
              "option": "bool"
            }
          },
          {
            "name": "admin",
            "type": {
              "option": "pubkey"
            }
          }
        ]
      }
    },
    {
      "name": "keyTaken",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "launch",
            "type": "pubkey"
          },
          {
            "name": "mint",
            "type": "pubkey"
          },
          {
            "name": "owner",
            "type": "pubkey"
          },
          {
            "name": "number",
            "type": "u16"
          },
          {
            "name": "keyPrice",
            "type": "u64"
          },
          {
            "name": "filled",
            "type": "bool"
          }
        ]
      }
    },
    {
      "name": "launch",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "creator",
            "type": "pubkey"
          },
          {
            "name": "mint",
            "type": "pubkey"
          },
          {
            "name": "quoteMint",
            "type": "pubkey"
          },
          {
            "name": "status",
            "type": {
              "defined": {
                "name": "launchStatus"
              }
            }
          },
          {
            "name": "terms",
            "type": {
              "defined": {
                "name": "terms"
              }
            }
          },
          {
            "name": "keyPrice",
            "docs": [
              "Price of one key, in base units of the ZEC token."
            ],
            "type": "u64"
          },
          {
            "name": "createdAt",
            "type": "i64"
          },
          {
            "name": "deadline",
            "type": "i64"
          },
          {
            "name": "filledAt",
            "type": "i64"
          },
          {
            "name": "keysTaken",
            "type": "u16"
          },
          {
            "name": "keysSettled",
            "docs": [
              "Keys whose holder has been refunded or has claimed."
            ],
            "type": "u16"
          },
          {
            "name": "reserveReturned",
            "docs": [
              "True once the creator's pool deposit has been paid back or spent."
            ],
            "type": "bool"
          },
          {
            "name": "pool",
            "docs": [
              "Liquidity pool address, set at launch."
            ],
            "type": "pubkey"
          },
          {
            "name": "bump",
            "type": "u8"
          },
          {
            "name": "escrowBump",
            "type": "u8"
          }
        ]
      }
    },
    {
      "name": "launchCreated",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "launch",
            "type": "pubkey"
          },
          {
            "name": "mint",
            "type": "pubkey"
          },
          {
            "name": "creator",
            "type": "pubkey"
          },
          {
            "name": "name",
            "type": "string"
          },
          {
            "name": "symbol",
            "type": "string"
          },
          {
            "name": "keyPrice",
            "type": "u64"
          },
          {
            "name": "keys",
            "type": "u16"
          },
          {
            "name": "deadline",
            "type": "i64"
          }
        ]
      }
    },
    {
      "name": "launchStatus",
      "type": {
        "kind": "enum",
        "variants": [
          {
            "name": "open"
          },
          {
            "name": "filled"
          },
          {
            "name": "launched"
          }
        ]
      }
    },
    {
      "name": "launched",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "launch",
            "type": "pubkey"
          },
          {
            "name": "mint",
            "type": "pubkey"
          },
          {
            "name": "pool",
            "type": "pubkey"
          },
          {
            "name": "poolQuote",
            "type": "u64"
          },
          {
            "name": "poolTokens",
            "type": "u64"
          },
          {
            "name": "tokensBurned",
            "type": "u64"
          },
          {
            "name": "lpBurned",
            "type": "u64"
          },
          {
            "name": "fee",
            "type": "u64"
          }
        ]
      }
    },
    {
      "name": "position",
      "docs": [
        "One wallet's key in one ceremony. Its address is derived from the launch",
        "and the wallet, so a wallet can never hold two."
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "owner",
            "type": "pubkey"
          },
          {
            "name": "launch",
            "type": "pubkey"
          },
          {
            "name": "number",
            "docs": [
              "Order in which this key was taken, starting at 1."
            ],
            "type": "u16"
          },
          {
            "name": "bump",
            "type": "u8"
          }
        ]
      }
    },
    {
      "name": "refunded",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "launch",
            "type": "pubkey"
          },
          {
            "name": "mint",
            "type": "pubkey"
          },
          {
            "name": "owner",
            "type": "pubkey"
          },
          {
            "name": "number",
            "type": "u16"
          },
          {
            "name": "amount",
            "type": "u64"
          }
        ]
      }
    },
    {
      "name": "terms",
      "docs": [
        "Platform settings. Every launch copies these at creation, so changing",
        "them never alters a ceremony that is already open."
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "keys",
            "docs": [
              "Keys per ceremony. One key per wallet."
            ],
            "type": "u16"
          },
          {
            "name": "launchFeeBps",
            "docs": [
              "Platform cut of the ZEC raised when a ceremony fills."
            ],
            "type": "u16"
          },
          {
            "name": "creationFeeLamports",
            "docs": [
              "Flat SOL fee to open a ceremony."
            ],
            "type": "u64"
          },
          {
            "name": "poolReserveLamports",
            "docs": [
              "SOL the creator deposits to pay for the liquidity pool's accounts.",
              "Returned in full if the ceremony does not fill; what the pool does",
              "not use is returned when it does."
            ],
            "type": "u64"
          },
          {
            "name": "durationSecs",
            "docs": [
              "How long a ceremony stays open."
            ],
            "type": "i64"
          },
          {
            "name": "graceSecs",
            "docs": [
              "If a filled ceremony has no pool within this window (for example the",
              "pool program is paused), key holders can refund in full."
            ],
            "type": "i64"
          },
          {
            "name": "totalSupply",
            "docs": [
              "Total coin supply (base units)."
            ],
            "type": "u64"
          },
          {
            "name": "saleSupply",
            "docs": [
              "Coins shared equally between the keys; the rest seeds the pool."
            ],
            "type": "u64"
          },
          {
            "name": "minKeyPrice",
            "docs": [
              "Allowed key price range, in base units of the ZEC token."
            ],
            "type": "u64"
          },
          {
            "name": "maxKeyPrice",
            "type": "u64"
          }
        ]
      }
    }
  ]
};
