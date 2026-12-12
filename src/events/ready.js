const { Events, REST, Routes } = require('discord.js');
const config = require('../config');
const { syncServerConfig } = require('../utils/configSync');
const { scheduleRagHourlySummaries } = require('../features/ragChat');
const {
  ensureAllApprovedGuildRolesExist,
  listenToApprovedGuilds,
  listenToPlayerGuildChanges,
  syncAllMembersVtcStatus,
  scheduleDailyVtcSync
} = require('../features/vtcSync');
const { commands } = require('../commands');

async function ensureUserRoleForMembers(client) {
  const userRoleId = require('../config/roles').SNOW_USER;
  let primaryGuildMembers = null;

  for (const guild of client.guilds.cache.values()) {
    try {
      const members = await guild.members.fetch();
      if (guild.id === (config.channels?.GUILD_ID || '1558597413357363263')) {
        primaryGuildMembers = members;
      }

      if (!userRoleId) continue;

      const role = await guild.roles.fetch(userRoleId).catch(() => null);
      if (!role) {
        console.warn(`[AutoRole] SNOW_USER role (${userRoleId}) was not found in ${guild.name}; skipping role assignment.`);
        continue;
      }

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

  if (!userRoleId) {
    console.warn('[AutoRole] SNOW_USER role is not configured; skipping startup role check.');
  }
  return primaryGuildMembers;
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
    const primaryGuildMembers = await ensureUserRoleForMembers(client);

    // Verify all approved guild roles exist and create any missing ones above VTC Drivers
    await ensureAllApprovedGuildRolesExist(client);

    // Refresh VTC roles and name tags for existing members on every restart.
    if (primaryGuildMembers) {
      await syncAllMembersVtcStatus(client, primaryGuildMembers);
    } else {
      console.warn('[VTCSync] Startup member sync skipped because the primary guild member list was unavailable.');
    }

    // Start Realtime listener for newly added approved guilds
    listenToApprovedGuilds(client);

    // Start Realtime listener for player guild changes
    listenToPlayerGuildChanges(client);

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

  }
};
