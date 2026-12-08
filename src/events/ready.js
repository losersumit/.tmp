const { Events, REST, Routes } = require('discord.js');
const config = require('../config');
const { syncServerConfig } = require('../utils/configSync');
const { scheduleRagHourlySummaries } = require('../features/ragChat');
const { startUvsMonitor } = require('../features/uvsMonitor');
const {
  ensureAllApprovedGuildRolesExist,
  listenToApprovedGuilds,
  syncAllMembersVtcStatus,
  scheduleDailyVtcSync
} = require('../features/vtcSync');
const { commands } = require('../commands');

async function ensureUserRoleForMembers(client) {
  const userRoleId = require('../config/roles').SNOW_USER;
  if (!userRoleId) {
    console.warn('[AutoRole] SNOW_USER role is not configured; skipping startup role check.');
    return;
  }

  for (const guild of client.guilds.cache.values()) {
    try {
      const role = await guild.roles.fetch(userRoleId).catch(() => null);
      if (!role) {
        console.warn(`[AutoRole] SNOW_USER role (${userRoleId}) was not found in ${guild.name}; skipping.`);
        continue;
      }

      const members = await guild.members.fetch();
      const membersNeedingRole = members.filter(member =>
        !member.user.bot && !member.roles.cache.has(userRoleId)
      );

      for (const member of membersNeedingRole.values()) {
        try {
          await member.roles.add(role);
          console.log(`[AutoRole] Assigned SNOW_USER to ${member.user.tag} (${member.id}).`);
        } catch (error) {
          console.error(`[AutoRole] Failed to assign SNOW_USER to ${member.user.tag} (${member.id}):`, error.message);
        }
      }

      console.log(`[AutoRole] Startup check complete for ${guild.name}: ${membersNeedingRole.size} member(s) assigned SNOW_USER.`);
    } catch (error) {
      console.error(`[AutoRole] Failed startup role check for ${guild.name}:`, error);
    }
  }
}

module.exports = {
  name: Events.ClientReady,
  once: true,
  async execute(client) {
    console.log(`🤖 Logged in as ${client.user.tag}`);
    console.log(`📋 Cabin Channel: ${config.discord.cabinChannelId}`);

    // Update all roles and channels on restart
    await syncServerConfig(client);

    // Ensure every existing human member has the configured User role.
    await ensureUserRoleForMembers(client);

    // Verify all approved guild roles exist and create any missing ones above VTC Drivers
    await ensureAllApprovedGuildRolesExist(client);

    // Refresh VTC roles and name tags for existing members on every restart.
    await syncAllMembersVtcStatus(client);

    // Start Realtime listener for newly added approved guilds
    listenToApprovedGuilds(client);

    // Schedule daily 12:00 AM GMT member VTC sync
    scheduleDailyVtcSync(client);

    // Register slash commands across guilds or globally
    try {
      console.log('🔄 Registering application (/) commands...');
      const commandsData = commands.map(cmd => cmd.data.toJSON());
      const rest = new REST({ version: '10' }).setToken(config.discord.token);

      // Deploy commands to all guilds the bot is currently in
      await Promise.all(client.guilds.cache.map(async (guild) => {
        try {
          await rest.put(
            Routes.applicationGuildCommands(client.user.id, guild.id),
            { body: commandsData }
          );
          console.log(`✅ Registered slash commands in guild: ${guild.name} (${guild.id})`);
        } catch (err) {
          console.error(`❌ Failed to register slash commands in guild ${guild.name}:`, err.message);
        }
      }));
    } catch (cmdErr) {
      console.error('❌ Error deploying application commands:', cmdErr);
    }

    // Schedule hourly RAG summaries for chat context
    scheduleRagHourlySummaries(client);

    // Start 5-minute UVS heartbeat monitor
    startUvsMonitor(client);
  }
};
