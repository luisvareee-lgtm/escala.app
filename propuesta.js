(function () {
      // Número comercial de contacto (actualizar si cambiás de línea dedicada para EskalApp)
      const CONTACT_WA = '5491126050224';

      function buildWaHref(message) {
        return `https://wa.me/${CONTACT_WA}?text=${encodeURIComponent(message)}`;
      }

      const defaultMsg = 'Hola, vi la propuesta comercial de EskalApp y quiero coordinar una demostración para mi negocio.';
      const topBtn = document.getElementById('btnTopWa');
      const mainBtn = document.getElementById('btnMainWa');
      if (topBtn) topBtn.href = buildWaHref(defaultMsg);
      if (mainBtn) mainBtn.href = buildWaHref(defaultMsg);

      document.querySelectorAll('.plan-cta').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.preventDefault();
          const plan = btn.dataset.plan || 'un plan';
          const modeLabel = activeBilling === 'annual' ? 'modalidad Anual' : (activeBilling === 'semiannual' ? 'modalidad Semestral' : 'modalidad Mensual');
          const msg = `Hola, vi la propuesta de EskalApp y me interesa consultar por el ${plan} (${modeLabel}) para mi negocio.`;
          window.open(buildWaHref(msg), '_blank', 'noopener');
        });
      });

      const printBtn = document.getElementById('btnPrintPdf');
      if (printBtn) printBtn.addEventListener('click', () => window.print());

      // --- Simulador realista por rubro ---
      const SIM_DATA = {
        vet: {
          title: 'Veterinaria y Peluquería Canina',
          sub: 'En línea · Responde texto, audio y fotos',
          pill: 'En local',
          note: 'En tu panel: turno guardado el Mié 30/12 10:00 hs · Ficha: Moro, 15 kg, sin bozal, 1ra vez · Sincronizado en tu Google Calendar.',
          html: `
            <div class="wa-msg client">
              <span class="wa-tag">Nota de voz · 0:08</span><br />
              Hola, quería turno de baño y corte para Moro, es un mestizo de 15 kilos, re tranquilo, es la primera vez que vamos.
              <span class="wa-time">18:42</span>
            </div>
            <div class="wa-msg bot">
              ¡Hola! Genial, ya anoté la ficha de Moro (15 kg, tranquilo, primera visita). El baño y corte para perro mediano está $38.000 y dura 1 hora. Tocá el botón para elegir horario libre:
              <span class="wa-time">18:42</span>
            </div>
            <div class="wa-interactive">
              <div class="wa-interactive-body"><strong>Horarios disponibles</strong><br />Elegí el día y horario que mejor te quede:</div>
              <div class="wa-interactive-btn">≡ Elegir horario</div>
            </div>
            <div class="wa-msg client">
              <strong>10:00 hs</strong><br />Mié 30/12 · Disponible (60 min)
              <span class="wa-time">18:43</span>
            </div>
            <div class="wa-interactive">
              <div class="wa-interactive-body">Te reservé temporalmente Baño y corte para el <strong>Mié 30/12 a las 10:00 hs</strong> (válido por 10 min). Tocá <strong>Confirmar turno</strong> para dejarlo fijo:</div>
              <div class="wa-interactive-btn">↩ Confirmar turno &nbsp;·&nbsp; Cambiar horario</div>
            </div>
          `,
        },
        salud: {
          title: 'Consultorio Odontológico / Estética',
          sub: 'En línea · Agenda multi-profesional',
          pill: 'Multi-profesional',
          note: 'En tu panel: turno asignado exclusivamente a la agenda de la Dra. López · Obra social OSDE 210 cargada desde la foto del carnet.',
          html: `
            <div class="wa-msg client">
              <span class="wa-tag">Foto enviada · Carnet OSDE 210</span><br />
              Buenas, quería turno para limpieza dental por la tarde, soy paciente nueva.
              <span class="wa-time">21:14</span>
            </div>
            <div class="wa-msg bot">
              ¡Hola! Tomé los datos de tu credencial OSDE 210. Antes de mostrarte los horarios libres de la tarde, elegí con qué profesional preferís atenderte:
              <span class="wa-time">21:14</span>
            </div>
            <div class="wa-interactive">
              <div class="wa-interactive-body"><strong>Elegí profesional</strong><br />Disponibilidad real por consultorio:</div>
              <div class="wa-interactive-btn">≡ Dra. López · Dr. Pérez</div>
            </div>
            <div class="wa-msg client">
              <strong>Dra. López</strong> · Jue 16:30 hs
              <span class="wa-time">21:15</span>
            </div>
            <div class="wa-msg bot">
              ¡Turno confirmado! Te esperamos el <strong>Jue 31/12 a las 16:30 hs</strong> con la Dra. López. Un día antes te enviamos un recordatorio automático por acá.
              <span class="wa-time">21:15</span>
            </div>
          `,
        },
        tec: {
          title: 'Servicio Técnico Refrigeración',
          sub: 'En línea · Pre-diagnóstico y visitas a domicilio',
          pill: 'A domicilio',
          note: 'En tu panel: visita agendada Mié 10:00 hs con síntomas técnicos (motor corta), foto del equipo y pin de Google Maps listo para salir.',
          html: `
            <div class="wa-msg client">
              <span class="wa-tag">Foto enviada · Heladera Saccol</span><br />
              Hola, dejó de enfriar abajo, ¿cuánto sale venir a revisarla en Longchamps?
              <span class="wa-time">15:18</span>
            </div>
            <div class="wa-msg bot">
              ¡Hola! Veo por la foto que es una heladera tradicional. Para llevar los repuestos adecuados, ¿el motor arranca o hace un “clic” y corta? La visita técnica en zona es $20.000 (fija según tu política configurada).
              <span class="wa-time">15:18</span>
            </div>
            <div class="wa-msg client">
              Hace un clic cada tanto y corta. ¿Podés venir mañana?
              <span class="wa-time">15:19</span>
            </div>
            <div class="wa-msg bot">
              ¡Visita confirmada! Vamos a estar pasando por tu domicilio el <strong>Mié 30/12 a las 10:00 hs</strong>. Tocá el botón de abajo para pasarnos tu ubicación exacta:
              <span class="wa-time">15:20</span>
            </div>
            <div class="wa-interactive">
              <div class="wa-interactive-body">Compartí tu ubicación GPS para llegar sin demoras.</div>
              <div class="wa-interactive-btn">Enviar ubicación</div>
            </div>
          `,
        },
      };

      function renderSim(key) {
        const d = SIM_DATA[key] || SIM_DATA.vet;
        document.getElementById('simTitle').textContent = d.title;
        document.getElementById('simSub').textContent = d.sub;
        document.getElementById('simModePill').textContent = d.pill;
        document.getElementById('simMessages').innerHTML = d.html;
        document.getElementById('simPanelNote').textContent = d.note;
        document.querySelectorAll('.sim-tab').forEach((t) => {
          const on = t.dataset.sim === key;
          t.classList.toggle('active', on);
          t.setAttribute('aria-selected', String(on));
        });
      }

      document.querySelectorAll('.sim-tab').forEach((t) => {
        t.addEventListener('click', () => renderSim(t.dataset.sim));
      });
      renderSim('vet');

      // --- Calculadora de retorno ---
      const fmtArs = (n) => '$' + Math.round(n).toLocaleString('es-AR');
      const rngTicket = document.getElementById('rngTicket');
      const rngMissed = document.getElementById('rngMissed');

      function updateRoi() {
        const ticket = Number(rngTicket.value || 35000);
        const missedWeek = Number(rngMissed.value || 3);
        const monthly = ticket * missedWeek * 4;
        const neededBase = Math.max(1, Math.ceil(85000 / ticket));
        const neededPro = Math.max(1, Math.ceil(125000 / ticket));

        document.getElementById('lblTicket').textContent = fmtArs(ticket);
        document.getElementById('lblMissed').textContent = `${missedWeek} por semana`;
        document.getElementById('lblMonthly').textContent = fmtArs(monthly);
        document.getElementById('lblPayback').innerHTML =
          `Con recuperar apenas <strong>${neededBase} ${neededBase === 1 ? 'turno' : 'turnos'} al mes</strong> cubrís el Plan Esencial, y con <strong>${neededPro} ${neededPro === 1 ? 'turno' : 'turnos'}</strong> cubrís el Plan Profesional.`;
      }

      if (rngTicket && rngMissed) {
        rngTicket.addEventListener('input', updateRoi);
        rngMissed.addEventListener('input', updateRoi);
        updateRoi();
      }

      // --- Toggle de modalidad de precios ---
      const PLANS = {
        monthly: {
          esencial: { main: '$85.000 <small>/ mes</small>', sub: '+ $180.000 instalación única (transferencia)' },
          pro: { main: '$125.000 <small>/ mes</small>', sub: '+ $280.000 instalación única (transferencia)' },
          omni: { main: '$195.000 <small>/ mes</small>', sub: '+ $450.000 instalación única (transferencia)' },
        },
        semiannual: {
          esencial: { main: '$523.500 <small>/ 6 meses</small>', sub: 'Incluye 50% OFF instalación + 15% OFF abono (equiv. $87.250/mes)' },
          pro: { main: '$777.500 <small>/ 6 meses</small>', sub: 'Incluye 50% OFF instalación + 15% OFF abono (equiv. $129.583/mes)' },
          omni: { main: '$1.219.500 <small>/ 6 meses</small>', sub: 'Incluye 50% OFF instalación + 15% OFF abono (equiv. $203.250/mes)' },
        },
        annual: {
          esencial: { main: '$850.000 <small>/ año</small>', sub: 'Instalación 100% bonificada + 2 meses sin cargo (equiv. $70.833/mes)' },
          pro: { main: '$1.250.000 <small>/ año</small>', sub: 'Instalación 100% bonificada + 2 meses sin cargo (equiv. $104.167/mes)' },
          omni: { main: '$1.950.000 <small>/ año</small>', sub: 'Instalación 100% bonificada + 2 meses sin cargo (equiv. $162.500/mes)' },
        },
      };

      let activeBilling = 'monthly';
      function setBilling(mode) {
        activeBilling = PLANS[mode] ? mode : 'monthly';
        const p = PLANS[activeBilling];
        document.getElementById('priceEsencial').innerHTML = p.esencial.main;
        document.getElementById('subEsencial').textContent = p.esencial.sub;
        document.getElementById('pricePro').innerHTML = p.pro.main;
        document.getElementById('subPro').textContent = p.pro.sub;
        document.getElementById('priceOmni').innerHTML = p.omni.main;
        document.getElementById('subOmni').textContent = p.omni.sub;

        document.querySelectorAll('.bill-btn').forEach((b) => {
          b.classList.toggle('active', b.dataset.billing === activeBilling);
        });
      }

      document.querySelectorAll('.bill-btn').forEach((b) => {
        b.addEventListener('click', () => setBilling(b.dataset.billing));
      });
    })();
