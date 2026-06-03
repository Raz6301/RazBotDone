// invites.js
const fs = require("fs");
const path = require("path");

const invitesFile = path.join(__dirname, "invites.json");
const joinsFile = path.join(__dirname, "joins.json"); // נוסיף קובץ חדש לשמירת הצטרפויות יומיות

function saveInvites(data) {
  fs.writeFileSync(invitesFile, JSON.stringify(data, null, 2));
}

function loadInvites() {
  if (!fs.existsSync(invitesFile)) return {};
  return JSON.parse(fs.readFileSync(invitesFile));
}

// פונקציה חדשה - שמירת הצטרפות יומית ל-joins.json
function logJoin() {
  let joins = [];
  if (fs.existsSync(joinsFile)) {
    joins = JSON.parse(fs.readFileSync(joinsFile));
  }

  const today = new Date().toISOString().split("T")[0];
  const existing = joins.find(j => j.date === today);
  if (existing) {
    existing.count++;
  } else {
    joins.push({ date: today, count: 1 });
  }

  fs.writeFileSync(joinsFile, JSON.stringify(joins, null, 2));
}

module.exports = function trackInvites(client) {
  const invitesCache = new Map();

  client.on("ready", async () => {
    for (const [guildId, guild] of client.guilds.cache) {
      const invites = await guild.invites.fetch().catch(() => []);
      invitesCache.set(guildId, new Map(invites.map(inv => [inv.code, inv.uses])));
    }
  });

  client.on("guildMemberAdd", async member => {
    const cachedInvites = invitesCache.get(member.guild.id);
    const newInvites = await member.guild.invites.fetch().catch(() => []);

    const usedInvite = newInvites.find(inv => {
      const prev = cachedInvites?.get(inv.code) || 0;
      return inv.uses > prev;
    });

    // עדכון קאש להזמנות הבאות
    invitesCache.set(member.guild.id, new Map(newInvites.map(inv => [inv.code, inv.uses])));

    const data = loadInvites();
    const inviterId = usedInvite?.inviter?.id;
    if (!inviterId) return;

    if (!data[inviterId]) {
      data[inviterId] = {
        count: 0,
        invited: [],
        dates: {}
      };
    }

    data[inviterId].count++;
    data[inviterId].invited.push(member.id);

    const today = new Date().toISOString().split("T")[0];
    if (!data[inviterId].dates[today]) data[inviterId].dates[today] = 0;
    data[inviterId].dates[today]++;

    saveInvites(data);
    logJoin(); // נרשום גם בקובץ ה-joins.json

    console.log(`📨 ${member.user.tag} הוזמן על ידי ${usedInvite.inviter.tag}`);
  });
};
