const { Client, GatewayIntentBits, Partials, PermissionsBitField, ChannelType, ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, StringSelectMenuBuilder, StringSelectMenuOptionBuilder } = require("discord.js");
require("dotenv").config();
const { GiveawaysManager } = require("discord-giveaways");
const config = require("./config.json");
const setupDashboard = require("./dashboard");
const trackInvites = require("./invites");
const fs = require("fs");
const path = require("path");
const express = require("express");
const app = express();

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
    GatewayIntentBits.GuildMessageReactions
  ],
  partials: [Partials.Channel, Partials.Message, Partials.Reaction]
});

client.giveawaysManager = new GiveawaysManager(client, {
  storage: './giveaways.json',
  default: {
    botsCanWin: false,
    embedColor: '#7c5cfc',
    embedColorEnd: '#6b7280',
    reaction: '🎉'
  }
});

const ticketLogs = new Map();
const userTickets = new Map();
const TICKET_COOLDOWN_MS = 5 * 60 * 1000;

// ===== [FEATURE 4] Level/XP System =====
const levelsFile = path.join(__dirname, "levels.json");
const xpCooldowns = new Map();

function loadLevels() {
  try { return JSON.parse(fs.readFileSync(levelsFile, "utf-8")); } catch { return {}; }
}
function saveLevels(data) {
  fs.writeFileSync(levelsFile, JSON.stringify(data, null, 2));
}
function xpForLevel(level) {
  return 5 * (level * level) + 50 * level + 100;
}

// ===== [FEATURE 5] Audit Log System =====
const auditFile = path.join(__dirname, "auditlog.json");
function addAuditLog(action, details) {
  let logs = [];
  try { logs = JSON.parse(fs.readFileSync(auditFile, "utf-8")); } catch {}
  logs.unshift({ action, details, timestamp: new Date().toISOString() });
  if (logs.length > 500) logs = logs.slice(0, 500);
  fs.writeFileSync(auditFile, JSON.stringify(logs, null, 2));
}

// ===== [FEATURE 6] Anti-Spam System =====
const spamTracker = new Map();

// ===== [FEATURE 3] Auto-Responder System =====
const autorepliesFile = path.join(__dirname, "autoreplies.json");
function loadAutoReplies() {
  try { return JSON.parse(fs.readFileSync(autorepliesFile, "utf-8")); } catch { return []; }
}

// ===== [FEATURE 7] Scheduled Messages =====
const scheduledFile = path.join(__dirname, "scheduled.json");
function loadScheduled() {
  try { return JSON.parse(fs.readFileSync(scheduledFile, "utf-8")); } catch { return []; }
}
function saveScheduled(data) {
  fs.writeFileSync(scheduledFile, JSON.stringify(data, null, 2));
}

// ===== [FEATURE 8] Reaction Roles =====
const reactionRolesFile = path.join(__dirname, "reactionroles.json");
function loadReactionRoles() {
  try { return JSON.parse(fs.readFileSync(reactionRolesFile, "utf-8")); } catch { return []; }
}

client.once("ready", async () => {
  console.log(`✅ הבוט התחבר בתור ${client.user.tag}`);
  const guild = client.guilds.cache.first();
  if (!guild) return console.log("❌ לא נמצא שרת");

  // ===== [FEATURE 10] Rotating Status =====
  let statusIndex = 0;
  const updatePresence = () => {
    const statuses = config.statusMessages || ["👥 {memberCount} חברים"];
    const activeGiveaways = client.giveawaysManager.giveaways.filter(g => !g.ended).length;
    const text = statuses[statusIndex % statuses.length]
      .replace("{memberCount}", guild.memberCount)
      .replace("{giveawayCount}", activeGiveaways);
    client.user.setPresence({
      activities: [{ name: text, type: 3 }],
      status: "online"
    });
    statusIndex++;
  };
  updatePresence();
  setInterval(updatePresence, 15000);

  setupDashboard(client, guild, app);
  trackInvites(client);

  // טעינת לוגים של טיקטים
  const ticketDir = path.join(__dirname, 'tickets');
  if (fs.existsSync(ticketDir)) {
    const files = fs.readdirSync(ticketDir).filter(f => f.endsWith('.json'));
    for (const file of files) {
      try {
        const content = fs.readFileSync(path.join(ticketDir, file), 'utf-8');
        ticketLogs.set(file.replace('.json', ''), JSON.parse(content));
      } catch {
        console.log(`⚠️ שגיאה בקריאת קובץ טיקט ${file}`);
      }
    }
    console.log(`📂 נטענו ${files.length} לוגים של טיקטים`);
  }

  // ===== [FEATURE 7] Scheduled Messages Checker =====
  setInterval(() => {
    const scheduled = loadScheduled();
    const now = Date.now();
    let changed = false;
    for (const msg of scheduled) {
      if (msg.sent) continue;
      if (now >= new Date(msg.sendAt).getTime()) {
        const channel = guild.channels.cache.find(c => c.name === msg.channelName);
        if (channel) {
          const embed = new EmbedBuilder()
            .setTitle("📢 הודעה מתוזמנת")
            .setDescription(msg.content)
            .setColor(0x7c5cfc)
            .setTimestamp();
          channel.send({ embeds: [embed] }).catch(() => {});
          addAuditLog("📢 הודעה מתוזמנת נשלחה", `ערוץ: ${msg.channelName}`);
        }
        msg.sent = true;
        changed = true;
      }
    }
    if (changed) saveScheduled(scheduled);
  }, 10000);

  console.log(`🚀 הבוט מוכן! שרת: ${guild.name} (${guild.memberCount} חברים)`);
  addAuditLog("🟢 בוט הופעל", `שרת: ${guild.name}`);
});

// ===== [FEATURE 2] Welcome System =====
client.on("guildMemberAdd", async member => {
  // Auto role
  const roleName = "👤 | Member";
  const role = member.guild.roles.cache.find(r => r.name === roleName);
  if (role) {
    try {
      await member.roles.add(role);
    } catch (err) {
      console.error(`❌ שגיאה בהוספת רול:`, err);
    }
  }

  // Welcome message
  if (config.welcome?.enabled && config.welcome?.channelName) {
    const channel = member.guild.channels.cache.find(c => c.name === config.welcome.channelName);
    if (channel) {
      const text = (config.welcome.message || "ברוך הבא {user}!")
        .replace("{user}", member.toString())
        .replace("{memberCount}", member.guild.memberCount)
        .replace("{server}", member.guild.name)
        .replace("{tag}", member.user.tag);

      const embed = new EmbedBuilder()
        .setTitle("👋 חבר חדש הצטרף!")
        .setDescription(text)
        .setThumbnail(member.user.displayAvatarURL({ size: 256 }))
        .setColor(parseInt((config.welcome.color || "#7c5cfc").replace("#", ""), 16))
        .setTimestamp()
        .setFooter({ text: `חבר #${member.guild.memberCount}` });

      channel.send({ embeds: [embed] }).catch(() => {});
    }
  }

  addAuditLog("👋 חבר הצטרף", `${member.user.tag} (${member.id})`);
});

// ===== [FEATURE 2] Goodbye System =====
client.on("guildMemberRemove", async member => {
  if (config.goodbye?.enabled && config.goodbye?.channelName) {
    const channel = member.guild.channels.cache.find(c => c.name === config.goodbye.channelName);
    if (channel) {
      const text = (config.goodbye.message || "{user} עזב את השרת")
        .replace("{user}", member.user.tag)
        .replace("{memberCount}", member.guild.memberCount)
        .replace("{server}", member.guild.name);

      const embed = new EmbedBuilder()
        .setTitle("😢 חבר עזב")
        .setDescription(text)
        .setThumbnail(member.user.displayAvatarURL({ size: 256 }))
        .setColor(parseInt((config.goodbye.color || "#ef4444").replace("#", ""), 16))
        .setTimestamp();

      channel.send({ embeds: [embed] }).catch(() => {});
    }
  }

  addAuditLog("🚪 חבר עזב", `${member.user.tag} (${member.id})`);
});

// ===== [FEATURE 5] Audit: Message Delete =====
client.on("messageDelete", async message => {
  if (!message.author || message.author.bot) return;
  addAuditLog("🗑️ הודעה נמחקה", `מאת: ${message.author.tag} | ערוץ: ${message.channel.name} | תוכן: ${message.content?.substring(0, 100) || "(ריק)"}`);
});

// ===== [FEATURE 5] Audit: Message Edit =====
client.on("messageUpdate", async (oldMessage, newMessage) => {
  if (!oldMessage.author || oldMessage.author.bot) return;
  if (oldMessage.content === newMessage.content) return;
  addAuditLog("✏️ הודעה נערכה", `מאת: ${oldMessage.author.tag} | ערוץ: ${oldMessage.channel.name} | לפני: ${oldMessage.content?.substring(0, 80)} | אחרי: ${newMessage.content?.substring(0, 80)}`);
});

// ===== [FEATURE 8] Reaction Roles Handler =====
client.on("messageReactionAdd", async (reaction, user) => {
  if (user.bot) return;
  try {
    if (reaction.partial) await reaction.fetch();
    if (reaction.message.partial) await reaction.message.fetch();

    const rrList = loadReactionRoles();
    const entry = rrList.find(r => r.messageId === reaction.message.id && r.emoji === reaction.emoji.name);
    if (!entry) return;

    const guild = reaction.message.guild;
    const member = await guild.members.fetch(user.id);
    const role = guild.roles.cache.get(entry.roleId);
    if (role && member) {
      await member.roles.add(role);
      addAuditLog("🏷️ Reaction Role ניתן", `${user.tag} קיבל רול ${role.name}`);
    }
  } catch (err) {
    console.error("שגיאה ב-Reaction Role Add:", err);
  }
});

client.on("messageReactionRemove", async (reaction, user) => {
  if (user.bot) return;
  try {
    if (reaction.partial) await reaction.fetch();
    if (reaction.message.partial) await reaction.message.fetch();

    const rrList = loadReactionRoles();
    const entry = rrList.find(r => r.messageId === reaction.message.id && r.emoji === reaction.emoji.name);
    if (!entry) return;

    const guild = reaction.message.guild;
    const member = await guild.members.fetch(user.id);
    const role = guild.roles.cache.get(entry.roleId);
    if (role && member) {
      await member.roles.remove(role);
      addAuditLog("🏷️ Reaction Role הוסר", `${user.tag} הורד רול ${role.name}`);
    }
  } catch (err) {
    console.error("שגיאה ב-Reaction Role Remove:", err);
  }
});

client.on("interactionCreate", async interaction => {
  if (!interaction.isButton() && !interaction.isStringSelectMenu()) return;

  const guild = interaction.guild;
  const member = interaction.member;

  if (interaction.customId === "open_ticket") {
    const existingChannel = guild.channels.cache.find(
      c =>
        c.type === ChannelType.GuildText &&
        c.name.startsWith("❎│") &&
        c.permissionOverwrites.cache.has(member.id) &&
        c.parent?.name !== "טיקטים סגורים"
    );

    if (existingChannel) {
      return interaction.reply({
        content: `🕒 כבר יש לך טיקט פתוח: ${existingChannel}. סגור אותו לפני פתיחת חדש.`,
        ephemeral: true
      });
    }

    const now = Date.now();
    const lastOpened = userTickets.get(member.id);
    if (lastOpened && now - lastOpened < TICKET_COOLDOWN_MS) {
      const remaining = Math.ceil((TICKET_COOLDOWN_MS - (now - lastOpened)) / 60000);
      return interaction.reply({
        content: `🕒 ניתן לפתוח טיקט חדש בעוד ${remaining} דקות.`,
        ephemeral: true
      });
    }

    await interaction.deferReply({ ephemeral: true });
    userTickets.set(member.id, now);

    const category = guild.channels.cache.find(c => c.name === "📨〢Support" && c.type === ChannelType.GuildCategory);
    const channelName = `❎│${member.user.username}`;

    try {
      const ticketChannel = await guild.channels.create({
        name: channelName,
        type: ChannelType.GuildText,
        parent: category?.id || null,
        permissionOverwrites: [
          {
            id: guild.id,
            deny: [PermissionsBitField.Flags.ViewChannel]
          },
          {
            id: member.id,
            allow: [PermissionsBitField.Flags.ViewChannel, PermissionsBitField.Flags.SendMessages]
          },
          ...guild.roles.cache.filter(r => r.permissions.has(PermissionsBitField.Flags.Administrator)).map(r => ({
            id: r.id,
            allow: [PermissionsBitField.Flags.ViewChannel, PermissionsBitField.Flags.SendMessages]
          }))
        ]
      });

      const closeBtn = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId("close_ticket")
          .setLabel("🔒 סגור טיקט")
          .setStyle(ButtonStyle.Danger)
      );

      const welcomeEmbed = new EmbedBuilder()
        .setTitle("📩 טיקט חדש")
        .setDescription(`שלום ${member}! צוות השרת יענה לך בהקדם.\nאנא תאר את הבעיה או הבקשה שלך.`)
        .setColor(0x7c5cfc)
        .setTimestamp()
        .setFooter({ text: `Ticket | ${member.user.tag}`, iconURL: member.user.displayAvatarURL() });

      await ticketChannel.send({ embeds: [welcomeEmbed], components: [closeBtn] });
      await interaction.editReply({ content: `✅ הטיקט נפתח בהצלחה! ${ticketChannel}` });

      ticketLogs.set(ticketChannel.id, []);
    } catch (err) {
      console.error("❌ שגיאה בפתיחת טיקט:", err);
      await interaction.editReply({ content: "❌ שגיאה בפתיחת הטיקט. נסה שוב מאוחר יותר." });
    }
  }

  if (interaction.customId === "close_ticket") {
    if (!interaction.member.permissions.has(PermissionsBitField.Flags.ManageMessages)) {
      return interaction.reply({ content: "❌ רק צוות השרת יכול לסגור טיקט.", ephemeral: true });
    }

    const reasonMenu = new ActionRowBuilder().addComponents(
      new StringSelectMenuBuilder()
        .setCustomId("select_close_reason")
        .setPlaceholder("בחר סיבה לסגירת הטיקט")
        .addOptions([
          new StringSelectMenuOptionBuilder().setLabel("טופל בהצלחה").setValue("טופל בהצלחה").setEmoji("✅"),
          new StringSelectMenuOptionBuilder().setLabel("כפול / טעות").setValue("כפול / טעות").setEmoji("🔄"),
          new StringSelectMenuOptionBuilder().setLabel("לא רלוונטי").setValue("לא רלוונטי").setEmoji("🚫"),
          new StringSelectMenuOptionBuilder().setLabel("ספאם").setValue("ספאם").setEmoji("⛔")
        ])
    );

    await interaction.reply({ content: "📝 בחר סיבה לסגירת הטיקט:", components: [reasonMenu], ephemeral: true });
  }


  if (interaction.customId === "select_close_reason") {
    const reason = interaction.values[0];
    await interaction.deferUpdate();

    const closeEmbed = new EmbedBuilder()
      .setTitle("🔒 טיקט נסגר")
      .setDescription(`הטיקט נסגר על ידי ${interaction.user}`)
      .addFields(
        { name: "סיבה", value: reason, inline: true },
        { name: "זמן סגירה", value: new Date().toLocaleString("he-IL"), inline: true }
      )
      .setColor(0xef4444)
      .setTimestamp();

    await interaction.channel.send({ embeds: [closeEmbed] });

    let closedCategoryName = "טיקטים סגורים";
    try {
      const filePath = path.join(__dirname, "closedCategory.txt");
      if (fs.existsSync(filePath)) {
        const content = fs.readFileSync(filePath, "utf-8").trim();
        if (content) closedCategoryName = content;
      }
    } catch (err) {
      console.warn("⚠️ שגיאה בקריאת קובץ קטגוריה:", err);
    }

    let hiddenCategory = interaction.guild.channels.cache.find(
      c => c.name === closedCategoryName && c.type === ChannelType.GuildCategory
    );

    if (!hiddenCategory) {
      hiddenCategory = await interaction.guild.channels.create({
        name: closedCategoryName,
        type: ChannelType.GuildCategory
      });
    }

    if (hiddenCategory) {
      await interaction.channel.setParent(hiddenCategory.id).catch(() => {});
    }

    await interaction.channel.permissionOverwrites.edit(interaction.guild.roles.everyone, {
      SendMessages: false,
      ViewChannel: false
    });

    // שמירת לוג טיקט
    const log = ticketLogs.get(interaction.channel.id) || [];
    const dir = path.join(__dirname, 'tickets');
    if (!fs.existsSync(dir)) fs.mkdirSync(dir);
    fs.writeFileSync(`${dir}/${interaction.channel.id}.json`, JSON.stringify(log, null, 2));
    console.log(`🔒 טיקט ${interaction.channel.name} נסגר | סיבה: ${reason}`);
  }
});

client.on("messageCreate", async message => {
  if (message.author.bot) return;
  if (!message.guild) return;

  // ===== [FEATURE 6] Anti-Spam Detection =====
  if (config.antiSpam?.enabled) {
    const userId = message.author.id;
    const now = Date.now();
    const window = config.antiSpam.timeWindow || 5000;
    const max = config.antiSpam.maxMessages || 5;

    if (!spamTracker.has(userId)) spamTracker.set(userId, []);
    const timestamps = spamTracker.get(userId);
    timestamps.push(now);

    // Remove old timestamps outside window
    const filtered = timestamps.filter(t => now - t < window);
    spamTracker.set(userId, filtered);

    if (filtered.length > max) {
      // Mute the user
      try {
        const muteDuration = config.antiSpam.muteDuration || 60000;
        await message.member.timeout(muteDuration, "Anti-Spam: שליחת הודעות מהירה מדי");
        await message.delete().catch(() => {});

        const spamEmbed = new EmbedBuilder()
          .setDescription(`${message.author} ${config.antiSpam.warnMessage || "🚫 זוהה ספאם! הושתקת."}`)
          .setColor(0xef4444)
          .setTimestamp();
        const warnMsg = await message.channel.send({ embeds: [spamEmbed] });
        setTimeout(() => warnMsg.delete().catch(() => {}), 5000);

        spamTracker.set(userId, []);
        addAuditLog("🔇 Anti-Spam השתקה", `${message.author.tag} הושתק ל-${muteDuration / 1000} שניות`);
      } catch (err) {
        console.error("שגיאה ב-Anti-Spam:", err);
      }
      return;
    }
  }

  // ===== Bad Words / Links Filter =====
  const msgLower = message.content.toLowerCase();
  const hasBadWord = config.forbiddenWords.some(word => msgLower.includes(word.toLowerCase()));
  const hasLink = config.blockLinks && /(https?:\/\/|discord\.gg|discordapp\.com\/invite)/i.test(message.content);

  if (hasBadWord || hasLink) {
    await message.delete().catch(() => {});

    const reason = hasBadWord ? "תוכן אסור" : "קישור חסום";
    try {
      const warningEmbed = new EmbedBuilder()
        .setDescription(`${message.author} 🚫 ההודעה שלך נמחקה | **${reason}**`)
        .setColor(0xef4444)
        .setTimestamp();

      const warningMsg = await message.channel.send({ embeds: [warningEmbed] });
      setTimeout(() => warningMsg.delete().catch(() => {}), 5000);
    } catch {
      console.log(`❗ שגיאה בשליחת אזהרה ב-${message.channel.name}`);
    }
    addAuditLog("🚫 הודעה סוננה", `מאת: ${message.author.tag} | סיבה: ${reason}`);
    return;
  }

  // ===== [FEATURE 4] XP/Level System =====
  if (config.levels?.enabled) {
    const userId = message.author.id;
    const cooldown = config.levels.xpCooldown || 60000;
    const lastXp = xpCooldowns.get(userId) || 0;

    if (Date.now() - lastXp > cooldown) {
      xpCooldowns.set(userId, Date.now());
      const levels = loadLevels();

      if (!levels[userId]) {
        levels[userId] = { xp: 0, level: 0, totalMessages: 0, username: message.author.tag };
      }

      levels[userId].username = message.author.tag;
      levels[userId].totalMessages = (levels[userId].totalMessages || 0) + 1;

      const xpGain = (config.levels.xpPerMessage || 15) + Math.floor(Math.random() * 10);
      levels[userId].xp += xpGain;

      const currentLevel = levels[userId].level;
      const xpNeeded = xpForLevel(currentLevel);

      if (levels[userId].xp >= xpNeeded) {
        levels[userId].level++;
        levels[userId].xp -= xpNeeded;

        // Level up notification
        const lvlMsg = (config.levels.levelUpMessage || "🎉 מזל טוב {user}! עלית לרמה **{level}**!")
          .replace("{user}", message.author.toString())
          .replace("{level}", levels[userId].level);

        const lvlEmbed = new EmbedBuilder()
          .setTitle("⬆️ עליית רמה!")
          .setDescription(lvlMsg)
          .setColor(0x7c5cfc)
          .setThumbnail(message.author.displayAvatarURL())
          .setTimestamp();

        const targetChannel = config.levels.levelUpChannel
          ? message.guild.channels.cache.find(c => c.name === config.levels.levelUpChannel)
          : message.channel;

        if (targetChannel) {
          targetChannel.send({ embeds: [lvlEmbed] }).catch(() => {});
        }

        addAuditLog("⬆️ עליית רמה", `${message.author.tag} עלה לרמה ${levels[userId].level}`);
      }

      saveLevels(levels);
    }
  }

  // ===== [FEATURE 3] Auto-Responder =====
  const autoReplies = loadAutoReplies();
  for (const ar of autoReplies) {
    if (!ar.enabled) continue;
    const trigger = ar.trigger?.toLowerCase();
    if (trigger && msgLower.includes(trigger)) {
      const response = ar.response
        .replace("{user}", message.author.toString())
        .replace("{server}", message.guild.name);

      if (ar.useEmbed) {
        const arEmbed = new EmbedBuilder()
          .setDescription(response)
          .setColor(0x7c5cfc)
          .setTimestamp();
        await message.channel.send({ embeds: [arEmbed] }).catch(() => {});
      } else {
        await message.channel.send(response).catch(() => {});
      }
      break;
    }
  }

  // ===== Ticket Logging =====
  if (message.channel.name?.startsWith("❎│")) {
    const existingLog = ticketLogs.get(message.channel.id) || [];
    existingLog.push({ user: message.author.tag, content: message.content });
    ticketLogs.set(message.channel.id, existingLog);
  }
});

app.listen(3000, () => {
  console.log("🌐 לוח הבקרה זמין בכתובת http://localhost:3000");
});

client.login(process.env.TOKEN);
