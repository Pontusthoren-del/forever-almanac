# Raw BiS lists per source

One file per source. `scripts/build-bis.mjs` merges them into `data/bis/<class>-<spec>.json`,
marking per slot whether the sources agree. Format:

    ## class/spec | updated=YYYY-MM-DD | url=...
    Slot | Item | Source
    stats: Hit 2.34 > Strength 2.00 > ...
    talents: 17/34/0 | Bloodthirst, Flurry, ...

Slots: Head Neck Shoulder Back Chest Wrist Hands Waist Legs Feet Finger Finger Trinket Trinket MainHand OffHand TwoHand Ranged
These are facts collected from the named source (item picks + where they drop), not copied guide text.
