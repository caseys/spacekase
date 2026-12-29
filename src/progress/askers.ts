/** Who asks for jobs (jobs.ts) and how, and one true thing for each kind. Only text. */
/** Somebody who asks for jobs. cares: what they care about, in a sentence. */
export interface Asker {
  name: string;
  job: string;
  cares: string;
}
export const ASKERS = {
  pell: {
    name: "Pell",
    job: "Weather forecaster",
    cares:
      "Has been wrong about every picnic so far, and won't give up on the next.",
  },
  vesper: {
    name: "Vesper",
    job: "Mapmaker",
    cares: "Can't sleep while there is a blank spot on a map.",
  },
  moss: {
    name: "Moss",
    job: "Gardener",
    cares: "Believes that any ground can grow something, if you ask it nicely.",
  },
  brine: {
    name: "Captain Brine",
    job: "Sailor, retired",
    cares: "Loves every sea there is, and gets sick on all of them.",
  },
  umber: {
    name: "Professor Umber",
    job: "Student of dust",
    cares: "Thinks small things are overlooked. Sneezes at the best ones.",
  },
  lark: {
    name: "Lark",
    job: "Teacher",
    cares: "Answers every question with a better one.",
  },
  nan: {
    name: "Nan Tully",
    job: "Grandmother of eleven",
    cares:
      "Has knitted for everybody, and now wants to see where they all live.",
  },
  quill: {
    name: "Quill",
    job: "Postmaster",
    cares: "Never lost a letter. One is late, and it is not to be spoken of.",
  },
  crumb: {
    name: "Crumb",
    job: "Baker",
    cares: "Holds that no place is far away once it has fresh bread.",
  },
  balm: {
    name: "Doctor Balm",
    job: "Doctor",
    cares: "Worries about everybody, in alphabetical order.",
  },
  gasket: {
    name: "Gasket",
    job: "Keeper of the orbital fuel store",
    cares: "Wants every tank full and every traveler home.",
  },
  slate: {
    name: "Slate",
    job: "Miner",
    cares: "Is a little afraid of the dark, and brings a very big lamp.",
  },
} satisfies Record<string, Asker>;
export type AskerId = keyof typeof ASKERS;

/** For each kind of job (progress/jobs.ts): three ways somebody asks for it, and one true thing to say once it is done. No amounts: those stand in the job. */
export const ASKS: Record<
  string,
  { asks: { who: AskerId; text: string }[]; fact: string }
> = {
  height: {
    asks: [
      {
        who: "pell",
        text: "My balloons all stop at the same height and sulk. Would you take my instruments higher?",
      },
      {
        who: "lark",
        text: "My class wants to know where the sky ends. I said: let's send something up and ask it.",
      },
      {
        who: "umber",
        text: "Something up there makes my needle wobble. I would like to wobble it on purpose.",
      },
    ],
    fact: "About every five kilometers up, the air is only half as thick. It never quite ends, it just gets thinner.",
  },
  orbit: {
    asks: [
      {
        who: "vesper",
        text: "There is a blank spot on my map and it looks at me. A satellite up there could look back.",
      },
      {
        who: "pell",
        text: "From above I could see the rain coming. Think of the picnics.",
      },
      {
        who: "quill",
        text: "A letter over the mountains takes a week. A satellite could pass it on before the ink is dry.",
      },
    ],
    fact: "The tilt of an orbit decides how far north and south it ever gets. Straight over the equator, a satellite never flies over the poles.",
  },
  air: {
    asks: [
      {
        who: "pell",
        text: "I need a bottle of nothing much. Open it up there, close it again, and please don't breathe in it.",
      },
      {
        who: "balm",
        text: "People ask me if mountain air is better for them. I would like to have a proper look at it.",
      },
      {
        who: "lark",
        text: "We have a bottle of air from the schoolyard. We would like a friend for it, from higher up.",
      },
    ],
    fact: "Dry air is the same mix high up as it is on the ground: a fifth of it is oxygen, the rest nitrogen and argon. There is just less of it.",
  },
  soil: {
    asks: [
      {
        who: "moss",
        text: "My beans are bored of this garden. Bring me a scoop of somewhere else.",
      },
      {
        who: "slate",
        text: "You can tell a lot about a place by what it leaves on your boots. Mine don't go that far.",
      },
      {
        who: "lark",
        text: "One of mine says that dirt is just dirt. I need a scoop, a lens, and about five minutes.",
      },
    ],
    fact: "A teaspoon of good soil can hold up to a billion bacteria, of thousands of kinds. It is one of the busiest places there is.",
  },
  sea: {
    asks: [
      {
        who: "brine",
        text: "I would fetch it myself, but the sea and I have agreed to write. One scoop from far out, please.",
      },
      {
        who: "umber",
        text: "Everybody looks at the waves. I would like to look at what is dissolved in them.",
      },
      {
        who: "crumb",
        text: "I want to bake a bread that tastes of the sea. It will need to be the right sea.",
      },
    ],
    fact: "A liter of sea water holds about 35 grams of salt. Much of it was washed out of the rocks on land, by rain and rivers, over a very long time.",
  },
  dust: {
    asks: [
      {
        who: "umber",
        text: "There is dust in orbit that is older than Tellus. Please bring me some, and please don't wipe it.",
      },
      {
        who: "gasket",
        text: "Something keeps scratching my windows up there. I would like to know what, and have a word with it.",
      },
      {
        who: "lark",
        text: "We are making a wish on a falling star. One of mine asked what it is made of. Would you catch one early?",
      },
    ],
    fact: "In orbit it isn't the size that does the damage, it's the speed. Even a fleck of paint can leave a pit in a window.",
  },
  far: {
    asks: [
      {
        who: "slate",
        text: "I have touched every rock round here twice. Bring me one that nobody has touched.",
      },
      {
        who: "moss",
        text: "I know. Nothing grows out there. I only want to hold it and tell it that it could.",
      },
      {
        who: "umber",
        text: "A scoop from another world. I have cleaned my desk for it. I have never cleaned my desk.",
      },
    ],
    fact: "Where there is no air, the dust is sharp. No wind and no water ever rolled its grains smooth.",
  },
  hop: {
    asks: [
      {
        who: "lark",
        text: "They have learned that the sky is blue and that space is black. They would like to see where it changes its mind.",
      },
      {
        who: "nan",
        text: "My knees have been on the ground all my life. I should like to give them a few minutes off.",
      },
      {
        who: "balm",
        text: "They keep asking me if floating is good for you. Take them up, bring them back, and I will ask them.",
      },
    ],
    fact: "At the edge of space gravity is still about four fifths as strong as on the ground. You float because you and the ship are falling together.",
  },
  ferry: {
    asks: [
      {
        who: "nan",
        text: "There is a birthday, and there is a lot of land in the way. We are all packed.",
      },
      {
        who: "balm",
        text: "Somebody there needs a doctor and I need a seat. I will bring my own biscuits.",
      },
      {
        who: "brine",
        text: "I said I would never set foot on a ship again. You have wings. That is a different matter.",
      },
    ],
    fact: "A wing holds a plane up by pushing air down. The slower you fly, the more the wing has to tilt to push down enough of it.",
  },
  tour: {
    asks: [
      {
        who: "nan",
        text: "Eleven grandchildren, and they all live somewhere down there. I should like to wave to them in one go.",
      },
      {
        who: "vesper",
        text: "I have drawn this world for thirty years. I would like to check it against the real one.",
      },
      {
        who: "crumb",
        text: "I get up before the sun every day. They say that up there it rises again and again. I would like to see it try.",
      },
    ],
    fact: "In a low orbit the sun rises on every trip round. Here that is about every three quarters of an hour.",
  },
  haul: {
    asks: [
      {
        who: "crumb",
        text: "They have had no fresh bread out there since spring. It is in the crates. Please don't sit on them.",
      },
      {
        who: "quill",
        text: "Parcels, for people who have stopped looking out of the window for them. Let's surprise them.",
      },
      {
        who: "balm",
        text: "Bandages, blankets, cough syrup. Nobody is ill yet. I like to be early.",
      },
    ],
    fact: "Where the load sits counts as much as what it weighs. Too far back, and a plane wants to lift its nose and won't put it down again.",
  },
  weather: {
    asks: [
      {
        who: "pell",
        text: "I said sun, and they had hail. Would you stand there with a weather box and tell me what it really does?",
      },
      {
        who: "brine",
        text: "I can smell a storm a day off, but only from the left. Have a proper look for me.",
      },
      {
        who: "crumb",
        text: "My dough sinks whenever the weather turns. Read the air there, and I'll know when to bake.",
      },
    ],
    fact: "Air presses on everything, and wind is air on its way from where it presses harder to where it presses less.",
  },
  supply: {
    asks: [
      {
        who: "quill",
        text: "Your people out there have mail, and I am told the base could do with a few other things too.",
      },
      {
        who: "crumb",
        text: "I have worked out how to pack a pie for another world. It is mostly crate. Will you take it to your people?",
      },
      {
        who: "balm",
        text: "I have made a list of what could go wrong at your base. Here is everything against the first page of it.",
      },
    ],
    fact: "On a small world a crate weighs less, but it is just as hard to get moving, and just as hard to stop.",
  },
  fuel: {
    asks: [
      {
        who: "gasket",
        text: "Somebody will come by up there one day with an empty tank and a long way to go. Let's be ready for them.",
      },
      {
        who: "vesper",
        text: "My next map is of a place very far away. It starts with a full tank, waiting in orbit.",
      },
      {
        who: "gasket",
        text: "I have polished the gauge and it still says empty. I think it wants fuel.",
      },
    ],
    fact: "Most of what leaves a pad is propellant, and most of that is gone before orbit. So a full tank up there is worth far more than one on the ground.",
  },
  ore: {
    asks: [
      {
        who: "slate",
        text: "A whole world nobody has dug in, and here I sit with a good shovel. Bring me some home.",
      },
      {
        who: "umber",
        text: "I can tell you how old it is, what it was, and where it has been. I only need a load of it.",
      },
      {
        who: "gasket",
        text: "If there is something useful in the ground out there, we won't have to carry so much up. Shall we look?",
      },
    ],
    fact: "To get into orbit from Selene takes less than a quarter of the speed it takes from Tellus. What is dug up there is cheap to send on.",
  },
};
/** Those who go past Selene ask as those do who go round once. */
ASKS.flyby = ASKS.tour;
