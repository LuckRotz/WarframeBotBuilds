import {
  Client, GatewayIntentBits, REST, Routes,
  ActionRowBuilder, ButtonBuilder, ButtonStyle,
  StringSelectMenuBuilder,
  ModalBuilder, TextInputBuilder, TextInputStyle,
  EmbedBuilder, MessageFlags,
} from 'discord.js';
import 'dotenv/config';
import {
  getItemsByCategory, addItemToCatalog, addBuild, getBuilds, getBuildsByItem,
  deleteBuild, addImageToBuild, removeImageFromBuild, getImageList, getBuildById,
  CATEGORIES, CATEGORY_LABELS,
} from './db.js';

const TOKEN = process.env.DISCORD_TOKEN;
const CHANNEL_ID = process.env.CHANNEL_ID;
const GUILD_ID = process.env.GUILD_ID;
const STORAGE_CHANNEL_ID = process.env.STORAGE_CHANNEL_ID;

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
    GatewayIntentBits.DirectMessages,
  ],
});

let lastMenuMsgId = null;
const pendingImages = new Map(); // userId -> { buildId, channelId, interaction }

function isVideoUrl(url) {
  try {
    const pathname = new URL(url).pathname;
    if (/\.(mp4|webm|mov|avi|mkv)$/i.test(pathname)) return true;
    if (/\.gif$/i.test(pathname)) return true;
    return false;
  } catch {
    return /\.(mp4|webm|mov|avi|mkv|gif)(\?|$)/i.test(url);
  }
}


function buildMediaEmbed(url, index, total) {
  const embed = new EmbedBuilder().setColor(0x5865F2);
  if (isVideoUrl(url)) {
    embed.setDescription(`🎬 Video #${index + 1} de ${total}`);
  } else {
    embed.setImage(url);
    embed.setDescription(`📷 Imagen #${index + 1} de ${total}`);
  }
  return embed;
}

client.once('clientReady', async () => {
  console.log(`Bot ready as ${client.user.tag}`);

  const rest = new REST().setToken(TOKEN);
  const commands = [
    {
      name: 'build',
      description: 'Menú principal de builds de Warframe',
    },
    {
      name: 'build-add',
      description: 'Agregar build rápido (autocomplete)',
      options: [
        {
          type: 3, name: 'categoria', description: 'Categoría', required: true,
          choices: CATEGORIES.map(c => ({ name: CATEGORY_LABELS[c], value: c })),
        },
        {
          type: 3, name: 'item', description: 'Item (empieza a escribir)', required: true, autocomplete: true,
        },
      ],
    },
    {
      name: 'build-list',
      description: 'Ver tus builds de un item (autocomplete)',
      options: [
        {
          type: 3, name: 'categoria', description: 'Categoría', required: true,
          choices: CATEGORIES.map(c => ({ name: CATEGORY_LABELS[c], value: c })),
        },
        {
          type: 3, name: 'item', description: 'Item (empieza a escribir)', required: true, autocomplete: true,
        },
      ],
    },
    {
      name: 'build-search',
      description: 'Buscar builds de todos (autocomplete)',
      options: [
        {
          type: 3, name: 'categoria', description: 'Categoría', required: true,
          choices: CATEGORIES.map(c => ({ name: CATEGORY_LABELS[c], value: c })),
        },
        {
          type: 3, name: 'item', description: 'Item (empieza a escribir)', required: true, autocomplete: true,
        },
      ],
    },
    {
      name: 'clear',
      description: 'Eliminar mensajes del canal (hasta ~500 en lotes)',
      options: [
        {
          type: 4, name: 'cantidad', description: 'Mensajes por lote (default 100, máx 100)',
          required: false, min_value: 1, max_value: 100,
        },
      ],
    },
    {
      name: 'item',
      description: 'Gestionar catálogo de items de Warframe',
      options: [
        {
          type: 1, name: 'add', description: 'Agregar un item al catálogo',
          options: [
            {
              type: 3, name: 'categoria', description: 'Categoría', required: true,
              choices: CATEGORIES.map(c => ({ name: CATEGORY_LABELS[c], value: c })),
            },
            { type: 3, name: 'nombre', description: 'Nombre del item (ej: Rhino)', required: true },
          ],
        },
        {
          type: 1, name: 'list', description: 'Listar items de una categoría',
          options: [
            {
              type: 3, name: 'categoria', description: 'Categoría', required: false,
              choices: CATEGORIES.map(c => ({ name: CATEGORY_LABELS[c], value: c })),
            },
          ],
        },
      ],
    },
  ];

  try {
    await rest.put(Routes.applicationGuildCommands(client.user.id, GUILD_ID), { body: commands });
    console.log('Slash commands registered');
  } catch (e) {
    console.error('Failed to register commands:', e);
  }

  await sendMenuToChannel();
  setInterval(sendMenuToChannel, 1200000);
});

async function sendMenuToChannel() {
  try {
    const channel = client.channels.cache.get(CHANNEL_ID);
    if (!channel) return;

    if (lastMenuMsgId) {
      try {
        const old = await channel.messages.fetch(lastMenuMsgId);
        await old.delete();
      } catch {}
    }

    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('add_build').setLabel('Agregar Build').setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId('my_builds').setLabel('Mis Builds').setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId('search_build').setLabel('Buscar Build').setStyle(ButtonStyle.Secondary),
    );

    const msg = await channel.send({
      content: '# Menú de Builds de Warframe\nUsa los botones para administrar tus builds.',
      components: [row],
    });
    lastMenuMsgId = msg.id;
  } catch (e) {
    console.error('sendMenuToChannel error:', e);
  }
}

client.on('interactionCreate', async (interaction) => {
  try {
    if (interaction.isAutocomplete()) return handleAutocomplete(interaction);

    if (interaction.channelId !== CHANNEL_ID) {
      if (interaction.isChatInputCommand()) {
        await interaction.reply({ content: 'Este bot solo funciona en el canal designado.', flags: MessageFlags.Ephemeral });
      }
      return;
    }

    if (interaction.isChatInputCommand()) {
      if (interaction.commandName === 'build') return showMainMenu(interaction);
      if (interaction.commandName === 'build-add') return handleBuildAddAuto(interaction);
      if (interaction.commandName === 'build-list') return handleBuildListAuto(interaction);
      if (interaction.commandName === 'build-search') return handleBuildSearchAuto(interaction);
      if (interaction.commandName === 'clear') return handleClear(interaction);
      if (interaction.commandName === 'item') {
        const sub = interaction.options.getSubcommand();
        if (sub === 'add') return handleItemAdd(interaction);
        if (sub === 'list') return handleItemList(interaction);
      }
    }
    if (interaction.isButton()) return handleButton(interaction);
    if (interaction.isStringSelectMenu()) return handleSelectMenu(interaction);
    if (interaction.isModalSubmit()) return handleModalSubmit(interaction);
  } catch (e) {
    console.error(e);
    const msg = 'Ocurrió un error inesperado.';
    if (interaction.replied || interaction.deferred) {
      await interaction.followUp({ content: msg, flags: MessageFlags.Ephemeral });
    } else {
      await interaction.reply({ content: msg, flags: MessageFlags.Ephemeral });
    }
  }
});

async function handleClear(interaction) {
  let amount = interaction.options.getInteger('cantidad') ?? 100;
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  let totalDeleted = 0;
  const maxIterations = 5;

  for (let iter = 0; iter < maxIterations && amount > 0; iter++) {
    let fetched;
    try {
      fetched = await interaction.channel.messages.fetch({ limit: Math.min(amount, 100), cache: false });
    } catch (e) {
      return interaction.editReply({
        content: `❌ Error al obtener mensajes: \`${e.message}\`. ¿El bot tiene permiso **Read Message History**?`,
      });
    }

    const toDelete = [...fetched.values()];

    if (!toDelete.length) break;

    try {
      const result = await interaction.channel.bulkDelete(toDelete, true);
      totalDeleted += result.size;
    } catch {
      for (const m of toDelete) {
        try { await m.delete(); totalDeleted++; } catch {}
      }
    }

    amount -= toDelete.length;
  }

  let msg = `🧹 Eliminados **${totalDeleted}** mensajes.`;

  if (amount > 0) {
    msg += `\n⚠️ Quedan mensajes sin borrar (solo se pueden eliminar hasta 500 por comando).`;
    msg += `\n💡 Para eliminar TODO, clona el canal: Click derecho → **Clonar Canal**, luego elimina el viejo y actualiza el \`.env\` con el nuevo ID.`;
  }

  await interaction.editReply({ content: msg });
}

async function showMainMenu(interaction) {
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('add_build').setLabel('Agregar Build').setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId('my_builds').setLabel('Mis Builds').setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId('search_build').setLabel('Buscar Build').setStyle(ButtonStyle.Secondary),
  );
  await interaction.reply({
    content: '# Menú de Builds de Warframe',
    components: [row],
    flags: MessageFlags.Ephemeral,
  });
}

async function handleItemAdd(interaction) {
  const categoria = interaction.options.getString('categoria');
  const nombre = interaction.options.getString('nombre').trim();
  if (!nombre) return interaction.reply({ content: 'El nombre no puede estar vacío.', flags: MessageFlags.Ephemeral });

  const result = addItemToCatalog(categoria, nombre);
  if (result.success) {
    await interaction.reply({ content: `✅ Item **${nombre}** agregado a **${CATEGORY_LABELS[categoria]}**.`, flags: MessageFlags.Ephemeral });
  } else {
    await interaction.reply({ content: `⚠️ El item **${nombre}** ya existe en ${CATEGORY_LABELS[categoria]}.`, flags: MessageFlags.Ephemeral });
  }
}

async function handleItemList(interaction) {
  const categoria = interaction.options.getString('categoria');
  const cats = categoria ? [categoria] : CATEGORIES;
  const lines = [];
  for (const cat of cats) {
    const items = getItemsByCategory(cat);
    if (items.length) {
      lines.push(`**${CATEGORY_LABELS[cat]}** (${items.length})`);
      lines.push(items.map(i => `  • ${i.name}`).join('\n'));
    }
  }
  await interaction.reply({
    content: lines.length ? lines.join('\n') : 'No hay items en el catálogo.',
    flags: MessageFlags.Ephemeral,
  });
}

async function handleAutocomplete(interaction) {
  const focused = interaction.options.getFocused(true);
  if (focused.name !== 'item') return interaction.respond([]);

  const category = interaction.options.getString('categoria');
  if (!category) return interaction.respond([]);

  const items = getItemsByCategory(category);
  const query = focused.value.toLowerCase();
  const filtered = items.filter(i => i.name.toLowerCase().includes(query)).slice(0, 25);

  await interaction.respond(filtered.map(i => ({ name: i.name, value: String(i.id) })));
}

async function handleBuildAddAuto(interaction) {
  const category = interaction.options.getString('categoria');
  const itemId = interaction.options.getString('item');
  const items = getItemsByCategory(category);
  const selected = items.find(i => String(i.id) === itemId);
  if (!selected) return interaction.reply({ content: '⚠️ Item no válido. Usa el autocomplete.', flags: MessageFlags.Ephemeral });

  const modal = new ModalBuilder().setCustomId(`build_form_${category}_${selected.id}`).setTitle('Nueva Build');
  modal.addComponents(
    new ActionRowBuilder().addComponents(
      new TextInputBuilder().setCustomId('build_name').setLabel('Nombre de la build').setStyle(TextInputStyle.Short)
        .setPlaceholder('Ej: Build tanque, Build DPS...').setRequired(true).setMaxLength(100),
    ),
    new ActionRowBuilder().addComponents(
      new TextInputBuilder().setCustomId('observations').setLabel('Observaciones (opcional)').setStyle(TextInputStyle.Paragraph)
        .setPlaceholder('Ej: Usar con mod de capacidad...').setRequired(false).setMaxLength(500),
    ),
    new ActionRowBuilder().addComponents(
      new TextInputBuilder().setCustomId('details').setLabel('Detalles (opcional)').setStyle(TextInputStyle.Paragraph)
        .setRequired(false).setMaxLength(1000),
    ),
  );
  await interaction.showModal(modal);
}

async function handleBuildListAuto(interaction) {
  const category = interaction.options.getString('categoria');
  const itemId = interaction.options.getString('item');
  const items = getItemsByCategory(category);
  const selected = items.find(i => String(i.id) === itemId);
  if (!selected) return interaction.reply({ content: '⚠️ Item no válido. Usa el autocomplete.', flags: MessageFlags.Ephemeral });

  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const builds = getBuilds(interaction.user.id, category, selected.name);

  if (!builds.length) {
    return interaction.editReply({ content: `No tienes builds de **${selected.name}** (${CATEGORY_LABELS[category]}).` });
  }

  const embeds = builds.map((b, idx) => {
    const images = getImageList(b);
    const imgCount = images.filter(u => !isVideoUrl(u)).length;
const vidCount = images.filter(isVideoUrl).length;
const parts = [];
if (imgCount > 1) parts.push(`📸 +${imgCount - 1} imagen(es)`);
if (vidCount > 0) parts.push(`🎬 ${vidCount} video(s)`);
const extra = parts.length ? `\n${parts.join(' · ')}` : '';
    return new EmbedBuilder()
      .setColor(0x5865F2)
      .setTitle(`${idx + 1}. ${b.build_name}`)
      .setDescription(`**${selected.name}** — ${CATEGORY_LABELS[category]}${extra}`)
      .setThumbnail(images[0] || null)
      .addFields(
        { name: 'Observaciones', value: b.observations || '(ninguna)', inline: false },
        { name: 'Detalles', value: b.details || '(ninguno)', inline: false },
      )
      .setFooter({ text: `ID: ${b.id} · ${b.created_at?.slice(0, 10) || ''}` });
  });

  const rows = builds.map(b => {
    const images = getImageList(b);
    const imgCount = images.length;
    const imgLabel = imgCount > 0 ? `🖼️ (${imgCount})` : '🖼️ 0';
    const firstVideoIdx = images.findIndex(isVideoUrl);
    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`del_${b.id}`).setLabel(`🗑️ ${b.build_name}`).setStyle(ButtonStyle.Danger),
      new ButtonBuilder().setCustomId(`viewimg_${b.id}`).setLabel(imgLabel).setStyle(ButtonStyle.Secondary),
    );
    if (firstVideoIdx !== -1) {
      row.addComponents(
        new ButtonBuilder().setCustomId(`playvid_${b.id}_${firstVideoIdx}`).setLabel('▶️ Video').setStyle(ButtonStyle.Secondary)
      );
    }
    return row;
  });

  await interaction.editReply({
    content: `**Tus builds de ${selected.name}** (${builds.length}/10):`,
    embeds: embeds.slice(0, 10),
    components: rows.slice(0, 5),
  });
}

async function handleBuildSearchAuto(interaction) {
  const category = interaction.options.getString('categoria');
  const itemId = interaction.options.getString('item');
  const items = getItemsByCategory(category);
  const selected = items.find(i => String(i.id) === itemId);
  if (!selected) return interaction.reply({ content: '⚠️ Item no válido. Usa el autocomplete.', flags: MessageFlags.Ephemeral });

  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const builds = getBuildsByItem(category, selected.name);

  if (!builds.length) {
    return interaction.editReply({ content: `No hay builds de **${selected.name}** (${CATEGORY_LABELS[category]}).` });
  }

  const embeds = builds.slice(0, 10).map((b, idx) => {
    const images = getImageList(b);
    const imgCount = images.filter(u => !isVideoUrl(u)).length;
const vidCount = images.filter(isVideoUrl).length;
const parts = [];
if (imgCount > 1) parts.push(`📸 +${imgCount - 1} imagen(es)`);
if (vidCount > 0) parts.push(`🎬 ${vidCount} video(s)`);
const extra = parts.length ? `\n${parts.join(' · ')}` : '';
    return new EmbedBuilder()
      .setColor(0x5865F2)
      .setTitle(`${idx + 1}. ${b.build_name}`)
      .setDescription(`**${b.item_name}** — ${CATEGORY_LABELS[b.category]} · Por <@${b.user_id}>${extra}`)
      .setThumbnail(images[0] || null)
      .addFields(
        { name: 'Observaciones', value: b.observations || '(ninguna)', inline: false },
        { name: 'Detalles', value: b.details || '(ninguno)', inline: false },
      )
      .setFooter({ text: `ID: ${b.id} · ${b.created_at?.slice(0, 10) || ''}` });
  });

  const showRows = builds.slice(0, 5).map(b => {
    const images = getImageList(b);
    const imgCount = images.length;
    const firstVideoIdx = images.findIndex(isVideoUrl);
    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`showimg_${b.id}`).setLabel(`🖼️ (${imgCount}) Ver`).setStyle(ButtonStyle.Secondary),
    );
    if (firstVideoIdx !== -1) {
      row.addComponents(
        new ButtonBuilder().setCustomId(`playvid_${b.id}_${firstVideoIdx}`).setLabel('▶️ Video').setStyle(ButtonStyle.Secondary)
      );
    }
    return row;
  });

  await interaction.editReply({
    content: `**Builds de ${selected.name}** (${builds.length} build(s)):`,
    embeds,
    components: showRows,
  });
}

async function handleButton(interaction) {
  const id = interaction.customId;

  if (id === 'add_build') return showCategoryDropdown(interaction, 'add');
  if (id === 'my_builds') return showCategoryDropdown(interaction, 'list');
  if (id === 'search_build') return showCategoryDropdown(interaction, 'search');
  if (id === 'add_back') return showCategoryDropdown(interaction, 'add');
  if (id === 'list_back') return showCategoryDropdown(interaction, 'list');
  if (id === 'search_back') return showCategoryDropdown(interaction, 'search');
  if (id === 'skip_img') return interaction.update({ content: '✅ Build guardada.', components: [] });
  if (id.startsWith('add_img_')) {
    const buildId = Number(id.replace('add_img_', ''));
    const exists = pendingImages.get(interaction.user.id);
    if (exists) {
      await interaction.reply({ content: '📸 Ya tienes una sesión activa. Revisa tus DMs.', flags: MessageFlags.Ephemeral });
      return;
    }

    let dmChannel;
    try {
      dmChannel = await interaction.user.createDM();
    } catch {
      return interaction.reply({ content: '❌ No puedo enviarte DM. Habilita "Mensajes directos" en este servidor y vuelve a intentarlo.', flags: MessageFlags.Ephemeral });
    }

    const timer = setTimeout(async () => {
      const p = pendingImages.get(interaction.user.id);
      if (p) {
        clearTimeout(p.timer);
        pendingImages.delete(interaction.user.id);
        interaction.followUp({ content: '⏰ Tiempo agotado. Usa `/build` otra vez si quieres agregar imágenes.', flags: MessageFlags.Ephemeral }).catch(() => {});
        dmChannel.send('⏰ Tiempo agotado. Tus imágenes se guardaron hasta ahora.').catch(() => {});
      }
    }, 180000);

    pendingImages.set(interaction.user.id, { buildId, channelId: dmChannel.id, interaction, timer });
    await dmChannel.send('📸 Envíame **imágenes o videos** en este DM. Se asociarán automáticamente a tu build.\nEscribe `listo` cuando termines o `cancelar` para salir.\n⏳ Tienes **3 minutos**.');
    await interaction.update({
      content: '✅ Te he enviado un DM. Envíame las imágenes allí, nadie más las verá.',
      components: [],
    });
    return;
  }
  if (id.startsWith('done_img_')) {
    const pending = pendingImages.get(interaction.user.id);
    if (pending?.timer) clearTimeout(pending.timer);
    pendingImages.delete(interaction.user.id);
    await interaction.update({ content: '✅ Imágenes guardadas.', components: [] });
    return;
  }
  if (id.startsWith('page_')) {
    const parts = id.split('_');
    const dir = parts[1];
    const mode = parts[2];
    const catParts = parts.slice(3, -1);
    const category = catParts.join('_');
    const currentPage = Number(parts[parts.length - 1]) || 0;
    const page = dir === 'next' ? currentPage + 1 : Math.max(0, currentPage - 1);
    return showItemSelect(interaction, category, mode, page, true);
  }
  if (id.startsWith('del_')) {
    const buildId = Number(id.replace('del_', ''));
    const ok = deleteBuild(buildId, interaction.user.id);
    await interaction.update({
      content: ok ? '✅ Build eliminada.' : '⚠️ No encontrada o no te pertenece.',
      components: [],
    });
  }
  if (id.startsWith('playvid_')) {
    const parts = id.split('_');
    const buildId = Number(parts[1]);
    const idx = Number(parts[2] || 0);
    const build = getBuildById(buildId);
    if (!build) {
      return interaction.reply({ content: '⚠️ Build no encontrada.', flags: MessageFlags.Ephemeral });
    }
    const images = getImageList(build);
    const videoUrl = images[idx];
    if (!videoUrl || !isVideoUrl(videoUrl)) {
      return interaction.reply({ content: '⚠️ Video no encontrado.', flags: MessageFlags.Ephemeral });
    }
    await interaction.reply({ content: videoUrl, flags: MessageFlags.Ephemeral });
    return;
  }
  if (id.startsWith('viewimg_') || id.startsWith('showimg_')) {
    const prefix = id.startsWith('viewimg_') ? 'viewimg_' : 'showimg_';
    const buildId = Number(id.replace(prefix, ''));
    const build = getBuildById(buildId);
    if (!build) {
      return interaction.reply({ content: '⚠️ Build no encontrada.', flags: MessageFlags.Ephemeral });
    }
    const isOwner = build.user_id === interaction.user.id;
    const images = getImageList(build);
    const components = [];

    if (images.length > 0) {
      const navRow = new ActionRowBuilder();
      if (images.length > 1) {
        navRow.addComponents(
          new ButtonBuilder().setCustomId(`img_next_${buildId}_0`).setLabel('▶️ Siguiente').setStyle(ButtonStyle.Primary)
        );
      }
      if (isVideoUrl(images[0])) {
        navRow.addComponents(
          new ButtonBuilder().setCustomId(`playvid_${buildId}_0`).setLabel('▶️ Ver video').setStyle(ButtonStyle.Secondary)
        );
      }
      if (navRow.components.length > 0) components.push(navRow);

      if (isOwner) {
        const rmRow = new ActionRowBuilder();
        for (let i = 0; i < Math.min(images.length, 5); i++) {
          rmRow.addComponents(
            new ButtonBuilder().setCustomId(`rmimg_${buildId}_${i}`).setLabel(`❌ #${i + 1}`).setStyle(ButtonStyle.Danger)
          );
        }
        components.push(rmRow);
      }
    } else {
      components.push(new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('img_close').setLabel('← Volver').setStyle(ButtonStyle.Secondary),
      ));
    }

    if (isOwner) {
      components.push(new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId(`add_img_${buildId}`).setLabel('🖼️ Agregar archivo(s)').setStyle(ButtonStyle.Success),
        new ButtonBuilder().setCustomId('img_close').setLabel('Cerrar').setStyle(ButtonStyle.Secondary),
      ));
    } else {
      components.push(new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('img_close').setLabel('Cerrar').setStyle(ButtonStyle.Secondary),
      ));
    }

    const contentType = images.some(isVideoUrl) ? 'archivos' : 'imágenes';
    await interaction.reply({
      content: images.length > 0
        ? `**${images.length} ${contentType}** de **${build.build_name}**${isOwner ? '' : ' — por ' + build.user_name}`
        : `**${build.build_name}** no tiene archivos aún.`,
      embeds: [buildMediaEmbed(images[0], 0, images.length)],
      components,
      flags: MessageFlags.Ephemeral,
    });
    return;
  }
  if (id.startsWith('rmimg_')) {
    const parts = id.split('_');
    const buildId = Number(parts[1]);
    const imageIdx = Number(parts[2]);
    const ok = removeImageFromBuild(buildId, imageIdx);
    if (ok) {
      const build = getBuildById(buildId);
      const images = getImageList(build || { image_url: '' });
      const comps = [];
      if (images.length > 0) {
        const navRow = new ActionRowBuilder();
        if (images.length > 1) {
          navRow.addComponents(
            new ButtonBuilder().setCustomId(`img_next_${buildId}_0`).setLabel('▶️ Siguiente').setStyle(ButtonStyle.Primary)
          );
        }
        if (isVideoUrl(images[0])) {
          navRow.addComponents(
            new ButtonBuilder().setCustomId(`playvid_${buildId}_0`).setLabel('▶️ Ver video').setStyle(ButtonStyle.Secondary)
          );
        }
        if (navRow.components.length > 0) comps.push(navRow);

        comps.push(new ActionRowBuilder().addComponents(
          ...images.slice(0, 5).map((_, i) =>
            new ButtonBuilder().setCustomId(`rmimg_${buildId}_${i}`).setLabel(`❌ #${i + 1}`).setStyle(ButtonStyle.Danger)
          )
        ));
      }
      comps.push(new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId(`add_img_${buildId}`).setLabel('🖼️ Agregar archivo(s)').setStyle(ButtonStyle.Success),
        new ButtonBuilder().setCustomId('img_close').setLabel('Cerrar').setStyle(ButtonStyle.Secondary),
      ));
      await interaction.update({
        content: `✅ Archivo #${imageIdx + 1} eliminado.${images.length ? ` Quedan ${images.length} archivo(s).` : ''}`,
        embeds: images.length > 0 ? [buildMediaEmbed(images[0], 0, images.length)] : [],
        components: comps,
      });
    } else {
      await interaction.reply({ content: '⚠️ No se pudo eliminar la imagen.', flags: MessageFlags.Ephemeral });
    }
    return;
  }
  if (id === 'img_close') {
    await interaction.update({ content: '✅ Cerrado.', components: [], embeds: [] });
    return;
  }
  if (id.startsWith('img_next_')) {
    const parts = id.split('_');
    const buildId = Number(parts[2]);
    const currentIdx = Number(parts[3]);
    const build = getBuildById(buildId);
    const images = getImageList(build || { image_url: '' });
    const nextIdx = (currentIdx + 1) % images.length;
    const comps = [];
    const navRow = new ActionRowBuilder();
    navRow.addComponents(
      new ButtonBuilder().setCustomId(`img_next_${buildId}_${nextIdx}`).setLabel('▶️ Siguiente').setStyle(ButtonStyle.Primary),
    );
    if (isVideoUrl(images[nextIdx])) {
      navRow.addComponents(
        new ButtonBuilder().setCustomId(`playvid_${buildId}_${nextIdx}`).setLabel('▶️ Ver video').setStyle(ButtonStyle.Secondary)
      );
    }
    comps.push(navRow);
    comps.push(new ActionRowBuilder().addComponents(
      ...images.slice(0, 5).map((_, i) =>
        new ButtonBuilder().setCustomId(`rmimg_${buildId}_${i}`).setLabel(`❌ #${i + 1}`).setStyle(ButtonStyle.Danger)
      )
    ));
    comps.push(new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`add_img_${buildId}`).setLabel('🖼️ Agregar imagen(es)').setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId('img_close').setLabel('Cerrar').setStyle(ButtonStyle.Secondary),
    ));
    await interaction.update({
      embeds: [buildMediaEmbed(images[nextIdx], nextIdx, images.length)],
      components: comps,
    });
    return;
  }
}

async function showCategoryDropdown(interaction, mode) {
  const select = new StringSelectMenuBuilder()
    .setCustomId(`cat_${mode}`)
    .setPlaceholder('Selecciona una categoría…');

  for (const cat of CATEGORIES) {
    select.addOptions({ label: CATEGORY_LABELS[cat], value: cat });
  }

  const row = new ActionRowBuilder().addComponents(select);
  await interaction.reply({
    content: '# Selecciona una categoría',
    components: [row],
    flags: MessageFlags.Ephemeral,
  });
}

async function showItemSelect(interaction, category, mode, page = 0, isUpdate = false) {
  const allItems = getItemsByCategory(category);
  if (!allItems.length) {
    const msg = `No hay items en **${CATEGORY_LABELS[category]}**. Usa \`/item add\` para agregar.`;
    if (isUpdate) {
      return interaction.update({ content: msg, components: [] });
    }
    return interaction.reply({ content: msg, flags: MessageFlags.Ephemeral });
  }

  const perPage = 25;
  const totalPages = Math.ceil(allItems.length / perPage);
  const items = allItems.slice(page * perPage, (page + 1) * perPage);

  const select = new StringSelectMenuBuilder()
    .setCustomId(`item_${mode}_${category}_${page}`)
    .setPlaceholder('Selecciona un item…');

  for (const item of items) {
    select.addOptions({ label: item.name, value: String(item.id) });
  }

  const components = [];
  const selectRow = new ActionRowBuilder().addComponents(select);
  components.push(selectRow);

  if (totalPages > 1) {
    const navRow = new ActionRowBuilder();
    if (page > 0) {
      navRow.addComponents(
        new ButtonBuilder().setCustomId(`page_prev_${mode}_${category}_${page}`).setLabel('← Anterior').setStyle(ButtonStyle.Secondary)
      );
    }
    if (page < totalPages - 1) {
      navRow.addComponents(
        new ButtonBuilder().setCustomId(`page_next_${mode}_${category}_${page}`).setLabel('Siguiente →').setStyle(ButtonStyle.Secondary)
      );
    }
    components.push(navRow);
  }

  const backRow = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`${mode}_back`).setLabel('← Atrás').setStyle(ButtonStyle.Danger),
  );
  components.push(backRow);

  const pageInfo = totalPages > 1 ? ` (página ${page + 1}/${totalPages})` : '';
  const payload = {
    content: `**${CATEGORY_LABELS[category]}** — Selecciona el item${pageInfo}:`,
    components,
  };

  if (isUpdate) {
    await interaction.update(payload);
  } else {
    await interaction.reply({ ...payload, flags: MessageFlags.Ephemeral });
  }
}

async function handleSelectMenu(interaction) {
  const parts = interaction.customId.split('_');
  const type = parts[0];
  const mode = parts[1];

  if (type === 'cat') {
    const category = interaction.values[0];
    return showItemSelect(interaction, category, mode);
  }

  if (type === 'item') {
    const page = Number(parts.pop());
    const category = parts.slice(2).join('_');
    const items = getItemsByCategory(category);
    const selected = items.find(i => String(i.id) === interaction.values[0]);
    if (!selected) return interaction.reply({ content: 'Item no encontrado.', flags: MessageFlags.Ephemeral });

    if (mode === 'add') {
      const modal = new ModalBuilder().setCustomId(`build_form_${category}_${selected.id}`).setTitle('Nueva Build');

      const nameInput = new TextInputBuilder()
        .setCustomId('build_name').setLabel('Nombre de la build').setStyle(TextInputStyle.Short)
        .setPlaceholder('Ej: Build tanque, Build DPS...').setRequired(true).setMaxLength(100);

      const obsInput = new TextInputBuilder()
        .setCustomId('observations').setLabel('Observaciones (opcional)').setStyle(TextInputStyle.Paragraph)
        .setPlaceholder('Ej: Usar con mod de capacidad...').setRequired(false).setMaxLength(500);

      const detInput = new TextInputBuilder()
        .setCustomId('details').setLabel('Detalles (opcional)').setStyle(TextInputStyle.Paragraph)
        .setRequired(false).setMaxLength(1000);

      modal.addComponents(
        new ActionRowBuilder().addComponents(nameInput),
        new ActionRowBuilder().addComponents(obsInput),
        new ActionRowBuilder().addComponents(detInput),
      );

      await interaction.showModal(modal);
    }

    if (mode === 'list') {
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      const builds = getBuilds(interaction.user.id, category, selected.name);

      if (!builds.length) {
        return interaction.editReply({
          content: `No tienes builds de **${selected.name}** (${CATEGORY_LABELS[category]}).`,
        });
      }

      const embeds = builds.map((b, idx) => {
        const images = getImageList(b);
        const imgCount = images.filter(u => !isVideoUrl(u)).length;
const vidCount = images.filter(isVideoUrl).length;
const parts = [];
if (imgCount > 1) parts.push(`📸 +${imgCount - 1} imagen(es)`);
if (vidCount > 0) parts.push(`🎬 ${vidCount} video(s)`);
const extra = parts.length ? `\n${parts.join(' · ')}` : '';
        return new EmbedBuilder()
          .setColor(0x5865F2)
          .setTitle(`${idx + 1}. ${b.build_name}`)
          .setDescription(`**${selected.name}** — ${CATEGORY_LABELS[category]}${extra}`)
          .setThumbnail(images[0] || null)
          .addFields(
            { name: 'Observaciones', value: b.observations || '(ninguna)', inline: false },
            { name: 'Detalles', value: b.details || '(ninguno)', inline: false },
          )
          .setFooter({ text: `ID: ${b.id} · ${b.created_at?.slice(0, 10) || ''}` });
      });

      const rows = builds.map(b => {
        const images = getImageList(b);
        const imgCount = images.length;
        const imgLabel = imgCount > 0 ? `🖼️ (${imgCount})` : '🖼️ 0';
        const firstVideoIdx = images.findIndex(isVideoUrl);
        const row = new ActionRowBuilder().addComponents(
          new ButtonBuilder()
            .setCustomId(`del_${b.id}`)
            .setLabel(`🗑️ ${b.build_name}`)
            .setStyle(ButtonStyle.Danger),
          new ButtonBuilder()
            .setCustomId(`viewimg_${b.id}`)
            .setLabel(imgLabel)
            .setStyle(ButtonStyle.Secondary),
        );
        if (firstVideoIdx !== -1) {
          row.addComponents(
            new ButtonBuilder().setCustomId(`playvid_${b.id}_${firstVideoIdx}`).setLabel('▶️ Video').setStyle(ButtonStyle.Secondary)
          );
        }
        return row;
      });

      await interaction.editReply({
        content: `**Tus builds de ${selected.name}** (${builds.length}/10):`,
        embeds: embeds.slice(0, 10),
        components: rows.slice(0, 5),
      });
    }

    if (mode === 'search') {
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      const builds = getBuildsByItem(category, selected.name);

      if (!builds.length) {
        return interaction.editReply({
          content: `No hay builds de **${selected.name}** (${CATEGORY_LABELS[category]}).`,
        });
      }

      const embeds = builds.slice(0, 10).map((b, idx) => {
        const images = getImageList(b);
        const imgCount = images.filter(u => !isVideoUrl(u)).length;
const vidCount = images.filter(isVideoUrl).length;
const parts = [];
if (imgCount > 1) parts.push(`📸 +${imgCount - 1} imagen(es)`);
if (vidCount > 0) parts.push(`🎬 ${vidCount} video(s)`);
const extra = parts.length ? `\n${parts.join(' · ')}` : '';
        return new EmbedBuilder()
          .setColor(0x5865F2)
          .setTitle(`${idx + 1}. ${b.build_name}`)
          .setDescription(`**${b.item_name}** — ${CATEGORY_LABELS[b.category]} · Por <@${b.user_id}>${extra}`)
          .setThumbnail(images[0] || null)
          .addFields(
            { name: 'Observaciones', value: b.observations || '(ninguna)', inline: false },
            { name: 'Detalles', value: b.details || '(ninguno)', inline: false },
          )
          .setFooter({ text: `ID: ${b.id} · ${b.created_at?.slice(0, 10) || ''}` });
      });

      const showRows = builds.slice(0, 5).map(b => {
        const images = getImageList(b);
        const imgCount = images.length;
        const firstVideoIdx = images.findIndex(isVideoUrl);
        const row = new ActionRowBuilder().addComponents(
          new ButtonBuilder().setCustomId(`showimg_${b.id}`).setLabel(`🖼️ (${imgCount}) Ver`).setStyle(ButtonStyle.Secondary)
        );
        if (firstVideoIdx !== -1) {
          row.addComponents(
            new ButtonBuilder().setCustomId(`playvid_${b.id}_${firstVideoIdx}`).setLabel('▶️ Video').setStyle(ButtonStyle.Secondary)
          );
        }
        return row;
      });

      await interaction.editReply({
        content: `**Builds de ${selected.name}** (${builds.length} build(s)):`,
        embeds,
        components: showRows,
      });
    }
  }
}

async function handleModalSubmit(interaction) {
  if (interaction.customId.startsWith('build_form_')) {
    const [, , category, itemId] = interaction.customId.split('_');
    const buildName = interaction.fields.getTextInputValue('build_name');
    const observations = interaction.fields.getTextInputValue('observations');
    const details = interaction.fields.getTextInputValue('details');

    const items = getItemsByCategory(category);
    const item = items.find(i => String(i.id) === itemId);
    if (!item) return interaction.reply({ content: 'Item no encontrado.', flags: MessageFlags.Ephemeral });

    const result = addBuild({
      userId: interaction.user.id,
      userName: interaction.user.username,
      category,
      itemName: item.name,
      buildName,
      imageUrl: '',
      observations,
      details,
    });

    if (result.success) {
      const buildId = result.buildId;
      const imgRow = new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId(`add_img_${buildId}`).setLabel('🖼️ Agregar Imagen').setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setCustomId('skip_img').setLabel('Omitir').setStyle(ButtonStyle.Secondary),
      );
      await interaction.reply({
        content: `✅ Build **${buildName}** guardada para **${item.name}** (${CATEGORY_LABELS[category]}).`,
        components: [imgRow],
        flags: MessageFlags.Ephemeral,
      });
    } else if (result.error === 'limit') {
      await interaction.reply({
        content: `⚠️ Ya tienes 10 builds de **${item.name}**. Elimina una antes de agregar otra.`,
        flags: MessageFlags.Ephemeral,
      });
    } else if (result.error === 'duplicate') {
      await interaction.reply({
        content: `⚠️ Ya tienes una build llamada **${buildName}** para **${item.name}**. Usa otro nombre.`,
        flags: MessageFlags.Ephemeral,
      });
    } else {
      await interaction.reply({ content: '⚠️ Error al guardar.', flags: MessageFlags.Ephemeral });
    }
  }
}

client.on('messageCreate', async (message) => {
  if (message.author.bot) return;
  if (!message.channel.isDMBased()) return;

  const pending = pendingImages.get(message.author.id);
  if (!pending) return;
  if (message.channelId !== pending.channelId) return;

  const text = message.content.trim().toLowerCase();

  if (text === 'listo' || text === 'cancelar') {
    if (pending.timer) clearTimeout(pending.timer);
    pendingImages.delete(message.author.id);
    await message.channel.send(text === 'listo' ? '✅ Imágenes guardadas.' : '❌ Cancelado.');
    await pending.interaction.followUp({
      content: text === 'listo' ? '✅ Imágenes guardadas.' : '❌ Cancelado.',
      flags: MessageFlags.Ephemeral,
    }).catch(() => {});
    return;
  }

  const attachment = message.attachments.first();
  if (!attachment || !attachment.contentType?.startsWith('image/') && !attachment.contentType?.startsWith('video/')) {
    await message.channel.send('❌ Eso no es una imagen ni video. Envía un archivo compatible o escribe `listo` para terminar.').catch(() => {});
    return;
  }

  // Re-upload to permanent storage channel
  let mediaUrl;
  try {
    const storageChannel = await client.channels.fetch(STORAGE_CHANNEL_ID);
    const stored = await storageChannel.send({ files: [attachment.url] });
    mediaUrl = stored.attachments.first().proxyURL;
  } catch {
    await message.channel.send('❌ Error al almacenar el archivo. Intenta de nuevo.');
    return;
  }

  // Delete DM message to keep it clean
  await message.delete().catch(() => {});

  const updated = addImageToBuild(pending.buildId, mediaUrl);
  const type = attachment.contentType?.startsWith('video/') ? '🎬 Video' : '📷 Imagen';

  if (updated) {
    await message.channel.send(`✅ ${type} agregado a la build **#${pending.buildId}**. Envía más o escribe \`listo\` para terminar.`);
  } else {
    await message.channel.send('⚠️ No se pudo asociar el archivo.');
  }
});

client.login(TOKEN);
