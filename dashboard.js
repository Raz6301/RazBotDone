// dashboard.js
const express = require("express");
const path = require("path");
const fs = require("fs");
const ms = require("ms");
const config = require("./config.json");

const setupTicketApi = require("./tickets-api");

function saveConfig() {
    fs.writeFileSync(path.join(__dirname, "config.json"), JSON.stringify(config, null, 2));
}

function setupDashboard(client, guild, app) {
    app.set("view engine", "ejs");
    app.set("views", path.join(__dirname, "views"));
    app.use(express.static(path.join(__dirname, "public")));
    app.use(express.urlencoded({ extended: true }));
    app.use(express.json());

    // ===== [FEATURE 1] Dashboard Password Protection =====
    app.use((req, res, next) => {
        if (req.path.startsWith("/api/") || req.path.startsWith("/style") || req.path.startsWith("/favicon")) return next();
        if (req.session?.authenticated) return next();

        // Simple cookie-based auth
        const authCookie = req.headers.cookie?.split(';').find(c => c.trim().startsWith('razbot_auth='));
        if (authCookie && authCookie.split('=')[1]?.trim() === 'true') return next();

        if (req.path === "/login") return next();
        if (req.method === "POST" && req.path === "/do-login") return next();

        res.redirect("/login");
    });

    app.get("/login", (req, res) => {
        res.render("login", { error: req.query.error || null });
    });

    app.post("/do-login", (req, res) => {
        const password = req.body.password?.trim();
        if (password === config.dashboardPassword) {
            res.setHeader('Set-Cookie', 'razbot_auth=true; Path=/; Max-Age=86400');
            res.redirect("/");
        } else {
            res.redirect("/login?error=1");
        }
    });

    app.get("/logout", (req, res) => {
        res.setHeader('Set-Cookie', 'razbot_auth=; Path=/; Max-Age=0');
        res.redirect("/login");
    });

    setupTicketApi(app);

    app.get("/", async (req, res) => {
        const stats = {
            users: guild.memberCount,
            channels: guild.channels.cache.size,
            roles: guild.roles.cache.size
        };

        const giveaways = await client.giveawaysManager.getAllGiveaways();

        const messages = {
            welcome: config.welcome?.message || "ברוך הבא לשרת!",
            invite: "הוזמנת על ידי חבר!",
            error: "אירעה שגיאה, אנא נסה שוב."
        };

        res.render("index", { stats, giveaways, messages, config });
    });

    // API לגרף הצטרפויות יומיות עם אפשרות סינון תאריכים
    app.get("/api/join-stats", (req, res) => {
        const joinsFile = path.join(__dirname, "joins.json");
        if (!fs.existsSync(joinsFile)) return res.json([]);

        let data = JSON.parse(fs.readFileSync(joinsFile));

        const { start, end } = req.query;
        if (start || end) {
            data = data.filter(entry => {
                const date = entry.date;
                if (start && date < start) return false;
                if (end && date > end) return false;
                return true;
            });
        }

        res.json(data);
    });

    app.get("/api/invites", async (req, res) => {
        const invitesFile = path.join(__dirname, "invites.json");
        let invitesData = {};
        try { invitesData = JSON.parse(fs.readFileSync(invitesFile, "utf-8")); } catch {}
        const formatted = await Promise.all(
            Object.entries(invitesData).map(async ([userId, data]) => {
                let username = "לא ידוע";
                try {
                    const user = await client.users.fetch(userId);
                    if (user) username = user.tag;
                } catch {}

                // Resolve invited users
                const invitedUsers = await Promise.all(
                    (data.invited || []).map(async (invitedId) => {
                        let invName = invitedId;
                        try {
                            const u = await client.users.fetch(invitedId);
                            if (u) invName = u.tag;
                        } catch {}
                        return { id: invitedId, username: invName };
                    })
                );

                return {
                    userId,
                    username,
                    count: data.count,
                    invited: invitedUsers,
                    dates: data.dates || {}
                };
            })
        );
        res.json(formatted);
    });

    // API: Top inviters summary
    app.get("/api/invites/top", async (req, res) => {
        const invitesFile = path.join(__dirname, "invites.json");
        let invitesData = {};
        try { invitesData = JSON.parse(fs.readFileSync(invitesFile, "utf-8")); } catch {}
        const total = Object.values(invitesData).reduce((sum, d) => sum + d.count, 0);
        const topInviter = Object.entries(invitesData).sort((a, b) => b[1].count - a[1].count)[0];
        let topName = "אין";
        if (topInviter) {
            try { const u = await client.users.fetch(topInviter[0]); if (u) topName = u.tag; } catch {}
        }
        res.json({ totalInvites: total, topInviter: topName, topCount: topInviter ? topInviter[1].count : 0, uniqueInviters: Object.keys(invitesData).length });
    });

    app.post("/toggle-blockLinks", (req, res) => {
        config.blockLinks = !config.blockLinks;
        fs.writeFileSync("./config.json", JSON.stringify(config, null, 2));
        res.redirect("/");
    });

    app.post("/toggle-blockPings", (req, res) => {
        config.blockPings = !config.blockPings;
        fs.writeFileSync("./config.json", JSON.stringify(config, null, 2));
        res.redirect("/");
    });

    app.post("/add-badword", (req, res) => {
        const word = req.body.word?.trim();
        if (word && !config.forbiddenWords.includes(word)) {
            config.forbiddenWords.push(word);
            fs.writeFileSync("./config.json", JSON.stringify(config, null, 2));
        }
        res.redirect("/#filters");
    });

    app.post("/remove-badword", (req, res) => {
        const word = req.body.word?.trim();
        if (word) {
            const idx = config.forbiddenWords.indexOf(word);
            if (idx !== -1) {
                config.forbiddenWords.splice(idx, 1);
                fs.writeFileSync("./config.json", JSON.stringify(config, null, 2));
            }
        }
        res.redirect("/#filters");
    });

    app.post("/send-ticket-button", async (req, res) => {
        const channelName = req.body.ticketChannel?.trim();
        const messageText = req.body.ticketMessage?.trim();
        const closedCategory = req.body.closedCategory?.trim();
        const channel = guild.channels.cache.find(c => c.name === channelName);
        if (!channel || !messageText) return res.redirect("/");

        if (closedCategory) {
            fs.writeFileSync("./closedCategory.txt", closedCategory);
        }

        const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require("discord.js");

        const embed = new EmbedBuilder()
            .setTitle("פתח טיקט 📩")
            .setDescription(messageText)
            .setColor(0x5865F2)
            .setFooter({ text: "Powered by RazBot", iconURL: client.user.displayAvatarURL() });

        const row = new ActionRowBuilder().addComponents(
            new ButtonBuilder()
                .setCustomId("open_ticket")
                .setLabel("📩 פתח טיקט")
                .setStyle(ButtonStyle.Primary)
        );

        await channel.send({ embeds: [embed], components: [row] });
        res.redirect("/");
    });

    app.post("/start-giveaway", async (req, res) => {
        const channelName = req.body.giveawayChannel?.trim();
        const durationStr = req.body.giveawayDuration?.trim();
        const winnerCount = parseInt(req.body.giveawayWinners);
        const prize = req.body.giveawayPrize?.trim();
        const channel = guild.channels.cache.find(c => c.name === channelName);

        if (!channel || !durationStr || !winnerCount || !prize) return res.redirect("/");

        const duration = ms(durationStr);

        const getHebrewDuration = (msValue) => {
            const seconds = Math.floor(msValue / 1000);
            if (seconds < 60) return `${seconds} שניות`;
            if (seconds < 3600) return `${Math.floor(seconds / 60)} דקות`;
            if (seconds < 86400) return `${Math.floor(seconds / 3600)} שעות`;
            return `${Math.floor(seconds / 86400)} ימים`;
        };

        client.giveawaysManager.start(channel, {
            duration,
            prize,
            winnerCount,
            hostedBy: null,
            messages: {
                giveaway: "🎉🎉 **הגרלה!** 🎉🎉",
                giveawayEnded: "🎉🎉 **ההגרלה הסתיימה** 🎉🎉",
                drawing: `ההגרלה מסתיימת בעוד: ${getHebrewDuration(duration)}`,
                inviteToParticipate: "הגב עם 🎉 כדי להשתתף!",
                winMessage: "🎉 מזל טוב {winners}, זכיתם ב**{this.prize}**!",
                embedFooter: "RazBot - הגרלות",
                noWinner: "ההגרלה בוטלה כי אף אחד לא השתתף 😢",
                winners: "זוכים",
                endedAt: "הסתיימה ב"
            }
        });

        res.redirect("/#giveaways");
    });

    app.get("/api/giveaways", async (req, res) => {
        const giveaways = await client.giveawaysManager.getAllGiveaways();
        res.json(giveaways);
    });

    app.post("/end-giveaway/:id", async (req, res) => {
        const giveaway = client.giveawaysManager.giveaways.find(g => g.messageId === req.params.id);
        if (!giveaway) return res.send("לא נמצאה הגרלה");

        client.giveawaysManager.end(giveaway.messageId)
            .then(() => res.redirect("/#giveaways"))
            .catch(() => res.send("שגיאה בסיום ההגרלה"));
    });

    app.post("/reroll-giveaway/:id", async (req, res) => {
        const giveaway = client.giveawaysManager.giveaways.find(g => g.messageId === req.params.id);
        if (!giveaway) return res.send("לא נמצאה הגרלה");

        client.giveawaysManager.reroll(giveaway.messageId)
            .then(() => res.redirect("/#giveaways"))
            .catch(() => res.send("שגיאה ברירול"));
    });

    app.post("/delete-giveaway", async (req, res) => {
        const giveawayId = req.body.giveawayId?.trim();
        const giveaway = client.giveawaysManager.giveaways.find(g => g.messageId === giveawayId);
        if (giveaway) await client.giveawaysManager.delete(giveaway.messageId);
        res.redirect("/#giveaways");
    });

    // ===== Pick Winners Manually =====
    app.get("/api/giveaway-participants/:id", async (req, res) => {
        try {
            const giveaway = client.giveawaysManager.giveaways.find(g => g.messageId === req.params.id);
            if (!giveaway) return res.json({ success: false, error: "לא נמצאה הגרלה" });

            const channel = guild.channels.cache.get(giveaway.channelId);
            if (!channel) return res.json({ success: false, error: "ערוץ לא נמצא" });

            const msg = await channel.messages.fetch(giveaway.messageId).catch(() => null);
            if (!msg) return res.json({ success: false, error: "הודעה לא נמצאה" });

            const reaction = msg.reactions.cache.get('🎉');
            if (!reaction) return res.json({ success: false, participants: [] });

            const users = await reaction.users.fetch();
            const participants = users
                .filter(u => !u.bot)
                .map(u => ({ id: u.id, username: u.tag, avatar: u.displayAvatarURL({ size: 32 }) }));

            res.json({ success: true, participants, prize: giveaway.prize, winnerCount: giveaway.winnerCount });
        } catch (err) {
            console.error("שגיאה בטעינת משתתפים:", err);
            res.json({ success: false, error: "שגיאה בטעינת משתתפים" });
        }
    });

    app.post("/api/pick-winners/:id", async (req, res) => {
        try {
            const giveaway = client.giveawaysManager.giveaways.find(g => g.messageId === req.params.id);
            if (!giveaway) return res.json({ success: false, error: "לא נמצאה הגרלה" });

            const { winnerIds } = req.body;
            if (!winnerIds || !winnerIds.length) return res.json({ success: false, error: "לא נבחרו זוכים" });

            const channel = guild.channels.cache.get(giveaway.channelId);
            if (!channel) return res.json({ success: false, error: "ערוץ לא נמצא" });

            // End the giveaway first
            try { await client.giveawaysManager.end(giveaway.messageId); } catch {}

            // Send custom winner announcement
            const { EmbedBuilder } = require("discord.js");
            const winners = [];
            for (const id of winnerIds) {
                try {
                    const user = await client.users.fetch(id);
                    if (user) winners.push(user);
                } catch {}
            }

            if (winners.length === 0) return res.json({ success: false, error: "לא ניתן למצוא את הזוכים" });

            const winnerMentions = winners.map(w => `<@${w.id}>`).join(', ');
            const embed = new EmbedBuilder()
                .setTitle("🎉🎉 **ההגרלה הסתיימה** 🎉🎉")
                .setDescription(`**הפרס:** ${giveaway.prize}\n\n**🏆 הזוכים (נבחרו ידנית):**\n${winnerMentions}`)
                .setColor(0x7c5cfc)
                .setFooter({ text: "RazBot - הגרלות | זוכים נבחרו ידנית" })
                .setTimestamp();

            await channel.send({ content: `🎉 מזל טוב ${winnerMentions}! זכיתם ב**${giveaway.prize}**! (נבחרו ידנית)`, embeds: [embed] });

            res.json({ success: true });
        } catch (err) {
            console.error("שגיאה בבחירת זוכים:", err);
            res.json({ success: false, error: "שגיאה בבחירת זוכים" });
        }
    });

    app.post("/edit-giveaway/:id", async (req, res) => {
        try {
            const giveaway = client.giveawaysManager.giveaways.find(g => g.messageId === req.params.id);
            if (!giveaway) return res.json({ success: false, error: "לא נמצאה הגרלה" });

            const { newEndTime, addTime } = req.body;
            let newEndAt;

            if (addTime) {
                const addMs = ms(addTime);
                if (!addMs) return res.json({ success: false, error: "פורמט זמן לא תקין" });
                newEndAt = giveaway.endAt + addMs;
            } else if (newEndTime) {
                newEndAt = new Date(newEndTime).getTime();
                if (isNaN(newEndAt)) return res.json({ success: false, error: "תאריך לא תקין" });
            } else {
                return res.json({ success: false, error: "נא לבחור זמן חדש" });
            }

            if (newEndAt <= Date.now()) {
                return res.json({ success: false, error: "הזמן החדש חייב להיות בעתיד" });
            }

            giveaway.endAt = newEndAt;
            giveaway.data = giveaway.data || {};

            const giveawaysFile = path.join(__dirname, "giveaways.json");
            const allGiveaways = JSON.parse(fs.readFileSync(giveawaysFile, "utf-8"));
            const idx = allGiveaways.findIndex(g => g.messageId === req.params.id);
            if (idx !== -1) {
                allGiveaways[idx].endAt = newEndAt;
                fs.writeFileSync(giveawaysFile, JSON.stringify(allGiveaways, null, 2));
            }

            res.json({ success: true });
        } catch (err) {
            console.error("שגיאה בעריכת הגרלה:", err);
            res.json({ success: false, error: "שגיאה פנימית" });
        }
    });

    // ===== [FEATURE 2] Welcome/Goodbye Settings =====
    app.post("/save-welcome", (req, res) => {
        config.welcome = config.welcome || {};
        config.welcome.enabled = req.body.enabled === "on";
        config.welcome.channelName = req.body.channelName?.trim() || "";
        config.welcome.message = req.body.message?.trim() || "";
        config.welcome.color = req.body.color || "#7c5cfc";
        saveConfig();
        res.redirect("/#welcome");
    });

    app.post("/save-goodbye", (req, res) => {
        config.goodbye = config.goodbye || {};
        config.goodbye.enabled = req.body.enabled === "on";
        config.goodbye.channelName = req.body.channelName?.trim() || "";
        config.goodbye.message = req.body.message?.trim() || "";
        config.goodbye.color = req.body.color || "#ef4444";
        saveConfig();
        res.redirect("/#welcome");
    });

    // ===== [FEATURE 3] Auto-Responder API =====
    app.get("/api/autoreplies", (req, res) => {
        const file = path.join(__dirname, "autoreplies.json");
        try { res.json(JSON.parse(fs.readFileSync(file, "utf-8"))); }
        catch { res.json([]); }
    });

    app.post("/api/autoreplies", (req, res) => {
        const file = path.join(__dirname, "autoreplies.json");
        const { trigger, response, useEmbed } = req.body;
        if (!trigger || !response) return res.json({ success: false });
        let replies = [];
        try { replies = JSON.parse(fs.readFileSync(file, "utf-8")); } catch {}
        replies.push({ trigger: trigger.trim(), response: response.trim(), useEmbed: !!useEmbed, enabled: true, id: Date.now().toString() });
        fs.writeFileSync(file, JSON.stringify(replies, null, 2));
        res.json({ success: true });
    });

    app.post("/api/autoreplies/delete", (req, res) => {
        const file = path.join(__dirname, "autoreplies.json");
        const { id } = req.body;
        let replies = [];
        try { replies = JSON.parse(fs.readFileSync(file, "utf-8")); } catch {}
        replies = replies.filter(r => r.id !== id);
        fs.writeFileSync(file, JSON.stringify(replies, null, 2));
        res.json({ success: true });
    });

    app.post("/api/autoreplies/toggle", (req, res) => {
        const file = path.join(__dirname, "autoreplies.json");
        const { id } = req.body;
        let replies = [];
        try { replies = JSON.parse(fs.readFileSync(file, "utf-8")); } catch {}
        const reply = replies.find(r => r.id === id);
        if (reply) reply.enabled = !reply.enabled;
        fs.writeFileSync(file, JSON.stringify(replies, null, 2));
        res.json({ success: true });
    });

    // ===== [FEATURE 4] Levels API =====
    app.get("/api/levels", (req, res) => {
        const file = path.join(__dirname, "levels.json");
        try {
            const data = JSON.parse(fs.readFileSync(file, "utf-8"));
            const sorted = Object.entries(data)
                .map(([id, d]) => ({ userId: id, username: d.username || "לא ידוע", level: d.level, xp: d.xp, totalMessages: d.totalMessages || 0 }))
                .sort((a, b) => b.level - a.level || b.xp - a.xp);
            res.json(sorted);
        } catch { res.json([]); }
    });

    app.post("/save-levels-config", (req, res) => {
        config.levels = config.levels || {};
        config.levels.enabled = req.body.enabled === "on";
        config.levels.xpPerMessage = parseInt(req.body.xpPerMessage) || 15;
        config.levels.xpCooldown = parseInt(req.body.xpCooldown) || 60000;
        config.levels.levelUpChannel = req.body.levelUpChannel?.trim() || "";
        config.levels.levelUpMessage = req.body.levelUpMessage?.trim() || "";
        saveConfig();
        res.redirect("/#levels");
    });

    // ===== [FEATURE 5] Audit Log API =====
    app.get("/api/auditlog", (req, res) => {
        const file = path.join(__dirname, "auditlog.json");
        try {
            let logs = JSON.parse(fs.readFileSync(file, "utf-8"));
            const limit = parseInt(req.query.limit) || 50;
            res.json(logs.slice(0, limit));
        } catch { res.json([]); }
    });

    // ===== [FEATURE 6] Anti-Spam Settings =====
    app.post("/save-antispam", (req, res) => {
        config.antiSpam = config.antiSpam || {};
        config.antiSpam.enabled = req.body.enabled === "on";
        config.antiSpam.maxMessages = parseInt(req.body.maxMessages) || 5;
        config.antiSpam.timeWindow = parseInt(req.body.timeWindow) || 5000;
        config.antiSpam.muteDuration = parseInt(req.body.muteDuration) || 60000;
        saveConfig();
        res.redirect("/#antispam");
    });

    // ===== [FEATURE 7] Scheduled Messages API =====
    app.get("/api/scheduled", (req, res) => {
        const file = path.join(__dirname, "scheduled.json");
        try { res.json(JSON.parse(fs.readFileSync(file, "utf-8"))); }
        catch { res.json([]); }
    });

    app.post("/api/scheduled", (req, res) => {
        const file = path.join(__dirname, "scheduled.json");
        const { channelName, content, sendAt } = req.body;
        if (!channelName || !content || !sendAt) return res.json({ success: false });
        let scheduled = [];
        try { scheduled = JSON.parse(fs.readFileSync(file, "utf-8")); } catch {}
        scheduled.push({ channelName: channelName.trim(), content: content.trim(), sendAt, sent: false, id: Date.now().toString() });
        fs.writeFileSync(file, JSON.stringify(scheduled, null, 2));
        res.json({ success: true });
    });

    app.post("/api/scheduled/delete", (req, res) => {
        const file = path.join(__dirname, "scheduled.json");
        const { id } = req.body;
        let scheduled = [];
        try { scheduled = JSON.parse(fs.readFileSync(file, "utf-8")); } catch {}
        scheduled = scheduled.filter(s => s.id !== id);
        fs.writeFileSync(file, JSON.stringify(scheduled, null, 2));
        res.json({ success: true });
    });

    // ===== [FEATURE 8] Reaction Roles API =====
    app.get("/api/reactionroles", (req, res) => {
        const file = path.join(__dirname, "reactionroles.json");
        try { res.json(JSON.parse(fs.readFileSync(file, "utf-8"))); }
        catch { res.json([]); }
    });

    app.post("/api/reactionroles", async (req, res) => {
        const file = path.join(__dirname, "reactionroles.json");
        const { channelName, messageId, emoji, roleName } = req.body;
        if (!messageId || !emoji || !roleName) return res.json({ success: false, error: "חסרים שדות" });

        const role = guild.roles.cache.find(r => r.name === roleName);
        if (!role) return res.json({ success: false, error: "רול לא נמצא" });

        let rr = [];
        try { rr = JSON.parse(fs.readFileSync(file, "utf-8")); } catch {}
        rr.push({ messageId: messageId.trim(), emoji: emoji.trim(), roleId: role.id, roleName: role.name, channelName: channelName?.trim() || "", id: Date.now().toString() });
        fs.writeFileSync(file, JSON.stringify(rr, null, 2));

        // Add reaction to message
        try {
            for (const [, ch] of guild.channels.cache) {
                if (ch.type !== 0) continue;
                try {
                    const msg = await ch.messages.fetch(messageId.trim());
                    if (msg) { await msg.react(emoji.trim()); break; }
                } catch {}
            }
        } catch {}

        res.json({ success: true });
    });

    app.post("/api/reactionroles/delete", (req, res) => {
        const file = path.join(__dirname, "reactionroles.json");
        const { id } = req.body;
        let rr = [];
        try { rr = JSON.parse(fs.readFileSync(file, "utf-8")); } catch {}
        rr = rr.filter(r => r.id !== id);
        fs.writeFileSync(file, JSON.stringify(rr, null, 2));
        res.json({ success: true });
    });

    // ===== [FEATURE 9] Server Backup/Export =====
    app.get("/api/backup", async (req, res) => {
        try {
            const roles = guild.roles.cache.map(r => ({ name: r.name, color: r.hexColor, position: r.position, permissions: r.permissions.bitfield.toString() }));
            const channels = guild.channels.cache.map(c => ({ name: c.name, type: c.type, parent: c.parent?.name || null, position: c.position }));
            const backup = {
                serverName: guild.name,
                memberCount: guild.memberCount,
                exportedAt: new Date().toISOString(),
                roles,
                channels,
                config: { ...config, dashboardPassword: "***" }
            };
            res.json(backup);
        } catch (err) {
            res.json({ error: "שגיאה ביצוא" });
        }
    });

    // ===== [FEATURE 10] Status Messages API =====
    app.post("/save-status-messages", (req, res) => {
        const messages = req.body.messages;
        if (Array.isArray(messages)) {
            config.statusMessages = messages.filter(m => m.trim());
            saveConfig();
        }
        res.json({ success: true });
    });

    // ===== Server roles list for UI =====
    app.get("/api/roles", (req, res) => {
        const roles = guild.roles.cache
            .filter(r => r.name !== "@everyone")
            .sort((a, b) => b.position - a.position)
            .map(r => ({ id: r.id, name: r.name, color: r.hexColor, members: r.members.size }));
        res.json(roles);
    });

    // ===== Server channels list for UI =====
    app.get("/api/channels", (req, res) => {
        const channels = guild.channels.cache
            .filter(c => c.type === 0)
            .map(c => ({ id: c.id, name: c.name, category: c.parent?.name || "" }));
        res.json(channels);
    });
}

module.exports = setupDashboard;
