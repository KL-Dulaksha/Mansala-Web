/* =====================================================================
   MANSALA — SUPABASE DATABASE, AUTH & STORAGE LAYER
   Replaces localStorage/IndexedDB with live Supabase Postgres, Auth,
   Storage buckets, and the manage-coordinators Edge Function.
   ===================================================================== */
(function () {
  'use strict';

  const WORKSPACE_KEY = 'mansala_active_workspace';
  const STORAGE_BUCKETS = {
    STUDY_MATERIALS: 'study-materials',
    PROJECT_MEDIA: 'project-media',
    DONATION_SLIPS: 'donation-slips'
  };

  const USERNAME_ALIASES = {
    admin: 'admin@mansala.ruh.ac.lk',
    coordinator1: 'coordinator1@mansala.ruh.ac.lk',
    cordinator1: 'coordinator1@mansala.ruh.ac.lk',
    coordinator2: 'coordinator2@mansala.ruh.ac.lk',
    cordinator2: 'coordinator2@mansala.ruh.ac.lk',
    coordinator3: 'coordinator3@mansala.ruh.ac.lk',
    cordinator3: 'coordinator3@mansala.ruh.ac.lk'
  };

  function getClient() {
    if (!window.mansalaSupabase) {
      throw new Error('Supabase client is not initialized. Ensure @supabase/supabase-js and js/supabase-config.js are loaded.');
    }
    return window.mansalaSupabase;
  }

  function todayISO() {
    return new Date().toISOString().split('T')[0];
  }

  function safeExt(fileName, fallback) {
    const clean = String(fileName || '').toLowerCase();
    const m = clean.match(/\.([a-z0-9]{1,8})$/);
    return m ? m[1] : (fallback || 'bin');
  }

  function sanitizeFilePart(name) {
    return String(name || 'file')
      .replace(/[^a-zA-Z0-9._-]+/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 60) || 'file';
  }

  function formatBytes(bytes) {
    const n = Number(bytes) || 0;
    if (n < 1024) return n + ' B';
    if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
    return (n / (1024 * 1024)).toFixed(1) + ' MB';
  }

  async function dataUrlToBlob(dataUrl) {
    const res = await fetch(dataUrl);
    return await res.blob();
  }

  function subjectKeyFromLabel(subject) {
    const s = String(subject || '').toLowerCase();
    return s.includes('math') ? 'mathematics' : 'science';
  }

  function typeKeyFromLabel(type) {
    const t = String(type || '').toLowerCase();
    if (t.includes('past')) return 'past-papers';
    if (t.includes('model')) return 'model-papers';
    if (t.includes('marking')) return 'marking-schemes';
    if (t.includes('revision')) return 'revision-materials';
    return 'notes';
  }

  function categoryLabels(cat) {
    if (cat === 'relief') {
      return { en: 'Disaster & Flood Relief', si: 'ආපදා සහන සේවා' };
    }
    if (cat === 'school-aid') {
      return { en: 'School Aid & Donations', si: 'පාසල් උපකරණ හා පරිත්‍යාග' };
    }
    return { en: 'School Seminar', si: 'පාසල් සම්මන්ත්‍රණය' };
  }

  function difficultyBadgeFor(diff) {
    const d = String(diff || '').toLowerCase();
    if (d === 'easy') return 'badge--easy';
    if (d === 'challenging' || d === 'hard') return 'badge--challenging';
    return 'badge--medium';
  }

  // ==================== IN-MEMORY CACHE ====================
  let cachedUser = null;
  const CACHE = {
    resources: [],
    quizzes: [],
    projectsUpcoming: [],
    projectsPast: [],
    donations: [],
    verifiedContributions: [],
    enquiries: [],
    coordinators: [],
    activity: [],
    settings: {
      notificationEmail: 'coordinator@mansala.ruh.ac.lk',
      directorEmail: 'admin@mansala.ruh.ac.lk',
      allowCoordinatorSelfPublish: true,
      publicResourcesVisible: true
    }
  };

  // ==================== ROW MAPPERS (snake_case <-> camelCase) ====================
  function mapProfile(row) {
    if (!row) return null;
    return {
      id: row.id,
      username: row.username || '',
      email: row.email || '',
      name: row.name || '',
      role: row.role || 'coordinator',
      hasCoordinatorPrivileges: row.has_coordinator_privileges !== false,
      title: row.title || '',
      department: row.department || 'Faculty of Science',
      assignedSubject: row.assigned_subject || 'Science & Mathematics',
      phone: row.phone || '',
      status: row.status || 'Active'
    };
  }

  function mapResource(row) {
    if (!row) return null;
    const topicsVal = Array.isArray(row.topics)
      ? row.topics.join(' ')
      : String(row.topics || '');
    return {
      id: row.id,
      title: row.title || '',
      titleSi: row.title_si || '',
      desc: row.description || '',
      descSi: row.desc_si || '',
      subject: row.subject || 'Science',
      subjectKey: row.subject_key || subjectKeyFromLabel(row.subject),
      type: row.type || 'Notes',
      typeKey: row.type_key || typeKeyFromLabel(row.type),
      year: row.year || '',
      grade: row.grade || '11',
      medium: row.medium || 'English',
      mediumKey: String(row.medium || 'English').trim().toLowerCase(),
      size: row.size || '',
      topics: topicsVal,
      downloadUrl: row.download_url || '',
      storagePath: row.storage_path || '',
      fileName: row.file_name || '',
      hasFile: Boolean(row.storage_path || row.file_name),
      ownerId: row.owner_id || '',
      ownerName: row.owner_name || '',
      status: row.status || 'published',
      dateAdded: row.date_added || todayISO()
    };
  }

  function mapQuiz(row) {
    if (!row) return null;
    const questions = Array.isArray(row.questions) ? row.questions : [];
    return {
      id: row.id,
      title: row.title || '',
      titleSi: row.title_si || '',
      topic: row.topic || '',
      topicSi: row.topic_si || '',
      desc: row.description || '',
      descSi: row.desc_si || '',
      subject: row.subject || 'Science',
      subjectKey: row.subject_key || subjectKeyFromLabel(row.subject),
      grade: row.grade || '',
      difficulty: row.difficulty || 'Medium',
      difficultyBadge: row.difficulty_badge || difficultyBadgeFor(row.difficulty),
      duration: Number(row.duration) || 0,
      questionsCount: Number(row.questions_count) || questions.length,
      questions: questions,
      ownerId: row.owner_id || '',
      ownerName: row.owner_name || '',
      status: row.status || 'draft',
      dateAdded: row.date_added || todayISO()
    };
  }

  function mapUpcomingProject(row) {
    if (!row) return null;
    return {
      id: row.id,
      category: row.category || 'seminar',
      categoryLabel: row.category_label || '',
      categoryLabelSi: row.category_label_si || '',
      schoolName: row.school_name || '',
      schoolNameSi: row.school_name_si || '',
      town: row.town || '',
      district: row.district || '',
      date: row.event_date || '',
      targetStudents: Number(row.target_students) || 0,
      beneficiaryText: row.beneficiary_text || '',
      beneficiaryTextSi: row.beneficiary_text_si || '',
      beneficiaryShort: row.beneficiary_short || '',
      beneficiaryShortSi: row.beneficiary_short_si || '',
      subject: row.subject || '',
      subjectSi: row.subject_si || '',
      targetAmount: Number(row.target_amount) || 0,
      raisedAmount: Number(row.raised_amount) || 0,
      description: row.description || '',
      descriptionSi: row.description_si || '',
      coverImg: row.cover_img || '',
      volunteerTeam: row.volunteer_team || 'Faculty of Science Volunteer Team'
    };
  }

  function mapPastProject(row) {
    if (!row) return null;
    return {
      id: row.id,
      category: row.category || 'seminar',
      categoryLabel: row.category_label || '',
      categoryLabelSi: row.category_label_si || '',
      schoolName: row.school_name || '',
      schoolNameSi: row.school_name_si || '',
      town: row.town || '',
      district: row.district || '',
      dateHeld: row.event_date || '',
      studentsReached: Number(row.target_students) || 0,
      beneficiaryText: row.beneficiary_text || '',
      beneficiaryTextSi: row.beneficiary_text_si || '',
      beneficiaryShort: row.beneficiary_short || '',
      beneficiaryShortSi: row.beneficiary_short_si || '',
      summary: row.summary || row.description || '',
      summarySi: row.summary_si || row.description_si || '',
      coverImg: row.cover_img || '',
      volunteerTeam: row.volunteer_team || 'Faculty of Science Volunteer Team',
      subjectFocus: row.subject || '',
      subjectFocusSi: row.subject_si || '',
      fullNarrative: row.full_narrative || row.summary || row.description || '',
      fullNarrativeSi: row.full_narrative_si || row.summary_si || row.description_si || '',
      gallery: Array.isArray(row.gallery) ? row.gallery : []
    };
  }

  function mapDonation(row) {
    if (!row) return null;
    return {
      id: row.id,
      donorName: row.donor_name || '',
      email: row.email || '',
      phone: row.phone || '',
      projectId: row.project_id || 'general',
      projectName: row.project_name || 'General Programme Fund',
      amount: Number(row.amount) || 0,
      paymentMethod: row.payment_method || 'Bank Transfer',
      reference: row.reference || '',
      date: row.donation_date || todayISO(),
      slipPath: row.slip_path || '',
      slipUrl: row.slip_url || '',
      notes: row.notes || '',
      status: row.status || 'pending',
      adminNotes: row.admin_notes || '',
      verifiedBy: row.verified_by || '',
      verifiedDate: row.verified_date || ''
    };
  }

  function mapVerifiedContribution(row) {
    if (!row) return null;
    return {
      id: row.id,
      donorName: row.donor_name || 'Anonymous Donor',
      projectId: row.project_id || 'general',
      projectName: row.project_name || 'General Outreach & Seminar Fund',
      amount: Number(row.amount) || 0,
      date: row.donation_date || todayISO(),
      createdAt: row.verified_at || ''
    };
  }

  function mapEnquiry(row) {
    if (!row) return null;
    return {
      id: row.id,
      senderName: row.sender_name || '',
      senderEmail: row.sender_email || '',
      subject: row.subject || '',
      category: row.category || 'General Inquiry',
      subjectArea: row.subject_area || 'General',
      receivedDate: row.received_date || todayISO(),
      status: row.status || 'Pending',
      message: row.message || '',
      assignedCoordinatorId: row.assigned_coordinator_id || '',
      assignedCoordinatorName: row.assigned_coordinator_name || ''
    };
  }

  function mapActivity(row) {
    if (!row) return null;
    return {
      id: row.id,
      timestamp: row.created_at || new Date().toISOString(),
      actorId: row.actor_id || 'system',
      actorName: row.actor_name || 'System',
      actorRole: row.actor_role || 'system',
      actionType: row.action_type || 'system',
      title: row.title || '',
      description: row.description || ''
    };
  }

  function mapSettings(row) {
    if (!row) return Object.assign({}, CACHE.settings);
    return {
      notificationEmail: row.notification_email || 'coordinator@mansala.ruh.ac.lk',
      directorEmail: row.director_email || 'admin@mansala.ruh.ac.lk',
      allowCoordinatorSelfPublish: row.allow_coordinator_self_publish !== false,
      publicResourcesVisible: row.public_resources_visible !== false
    };
  }

  // ==================== STORAGE & COMPRESSION HELPERS ====================
  async function compressImageToBlob(fileOrDataUrl, maxWidth, quality) {
    const mw = maxWidth || 1400;
    const q = quality || 0.82;
    let srcBlob;
    if (typeof fileOrDataUrl === 'string') {
      srcBlob = await dataUrlToBlob(fileOrDataUrl);
    } else {
      srcBlob = fileOrDataUrl;
    }

    if (!srcBlob || !srcBlob.type || !srcBlob.type.startsWith('image/')) {
      return srcBlob;
    }
    // Skip GIF/SVG
    if (srcBlob.type === 'image/gif' || srcBlob.type === 'image/svg+xml') {
      return srcBlob;
    }

    return new Promise((resolve) => {
      const url = URL.createObjectURL(srcBlob);
      const img = new Image();
      img.onload = function () {
        URL.revokeObjectURL(url);
        let w = img.naturalWidth || img.width;
        let h = img.naturalHeight || img.height;
        if (w > mw) {
          h = Math.round((h * mw) / w);
          w = mw;
        }
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, w, h);
        canvas.toBlob(
          (blob) => {
            resolve(blob || srcBlob);
          },
          'image/webp',
          q
        );
      };
      img.onerror = function () {
        URL.revokeObjectURL(url);
        resolve(srcBlob);
      };
      img.src = url;
    });
  }

  const MansalaFiles = {
    compressImageToBlob: compressImageToBlob,

    uploadStudyMaterial: async function (resourceId, fileOrDataUrl, fileName, mimeType) {
      const sb = getClient();
      const blob = typeof fileOrDataUrl === 'string'
        ? await dataUrlToBlob(fileOrDataUrl)
        : fileOrDataUrl;
      if (!blob) throw new Error('No file provided.');
      if (blob.size > 10 * 1024 * 1024) {
        throw new Error('File exceeds the 10 MB upload limit. Please host larger files on Google Drive and paste the link instead.');
      }
      const cleanName = sanitizeFilePart(fileName || (blob.name || (resourceId + '.pdf')));
      const path = `materials/${resourceId}/${Date.now()}-${cleanName}`;
      const contentType = mimeType || blob.type || 'application/pdf';

      const { error } = await sb.storage
        .from(STORAGE_BUCKETS.STUDY_MATERIALS)
        .upload(path, blob, { upsert: true, contentType });

      if (error) throw new Error('Storage upload failed: ' + error.message);

      const { data: pub } = sb.storage
        .from(STORAGE_BUCKETS.STUDY_MATERIALS)
        .getPublicUrl(path);

      return {
        storagePath: path,
        publicUrl: pub.publicUrl,
        fileName: fileName || cleanName,
        sizeLabel: formatBytes(blob.size)
      };
    },

    uploadProjectImage: async function (prefix, fileOrDataUrl) {
      const sb = getClient();
      const compressed = await compressImageToBlob(fileOrDataUrl, 1400, 0.82);
      if (!compressed) throw new Error('Invalid image file.');
      if (compressed.size > 5 * 1024 * 1024) {
        throw new Error('Image exceeds the 5 MB upload limit even after compression.');
      }
      const ext = compressed.type === 'image/webp' ? 'webp' : safeExt(fileOrDataUrl && fileOrDataUrl.name, 'jpg');
      const path = `${sanitizeFilePart(prefix || 'project')}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;

      const { error } = await sb.storage
        .from(STORAGE_BUCKETS.PROJECT_MEDIA)
        .upload(path, compressed, { upsert: true, contentType: compressed.type || 'image/webp' });

      if (error) throw new Error('Image upload failed: ' + error.message);

      const { data: pub } = sb.storage
        .from(STORAGE_BUCKETS.PROJECT_MEDIA)
        .getPublicUrl(path);

      return pub.publicUrl;
    },

    uploadDonationSlip: async function (donationId, fileOrDataUrl) {
      const sb = getClient();
      let blob = typeof fileOrDataUrl === 'string'
        ? await dataUrlToBlob(fileOrDataUrl)
        : fileOrDataUrl;
      if (!blob) throw new Error('No slip file provided.');

      const isPdf = (blob.type === 'application/pdf') ||
        (fileOrDataUrl && fileOrDataUrl.name && /\.pdf$/i.test(fileOrDataUrl.name));

      if (!isPdf && blob.type && blob.type.startsWith('image/')) {
        blob = await compressImageToBlob(blob, 1400, 0.82);
      }

      if (blob.size > 5 * 1024 * 1024) {
        throw new Error('Transfer slip exceeds the 5 MB limit.');
      }

      const ext = isPdf ? 'pdf' : (blob.type === 'image/webp' ? 'webp' : safeExt(fileOrDataUrl && fileOrDataUrl.name, 'jpg'));
      const path = `slips/${sanitizeFilePart(donationId)}-${Date.now()}.${ext}`;
      const contentType = isPdf ? 'application/pdf' : (blob.type || 'image/webp');

      const { error } = await sb.storage
        .from(STORAGE_BUCKETS.DONATION_SLIPS)
        .upload(path, blob, { upsert: false, contentType });

      if (error) throw new Error('Slip upload failed: ' + error.message);
      return { slipPath: path, isPdf: isPdf };
    },

    getDonationSlipUrl: async function (donation) {
      if (!donation) return { url: null, isPdf: false };
      if (donation.slipPath) {
        const sb = getClient();
        const { data, error } = await sb.storage
          .from(STORAGE_BUCKETS.DONATION_SLIPS)
          .createSignedUrl(donation.slipPath, 600);
        if (error) {
          console.warn('[Mansala] Signed URL failed:', error.message);
          return { url: null, isPdf: false, error: error.message };
        }
        return {
          url: data.signedUrl,
          isPdf: /\.pdf($|\?)/i.test(donation.slipPath)
        };
      }
      if (donation.slipUrl && (donation.slipUrl.startsWith('data:') || (donation.slipUrl.startsWith('http') && !donation.slipUrl.includes('sample-slip')))) {
        return {
          url: donation.slipUrl,
          isPdf: donation.slipUrl.startsWith('data:application/pdf') || /\.pdf($|\?)/i.test(donation.slipUrl)
        };
      }
      return { url: null, isPdf: false };
    },

    // Legacy no-op compatibility shims
    saveFile: async function () { return null; },
    getFile: async function (id) {
      const res = CACHE.resources.find(r => r.id === id);
      if (res && res.downloadUrl && /^https?:\/\//i.test(res.downloadUrl)) {
        return { id: res.id, downloadUrl: res.downloadUrl, fileName: res.fileName || (res.title + '.pdf'), storagePath: res.storagePath };
      }
      return null;
    },
    deleteFile: async function () { return true; }
  };

  // ==================== AUTHENTICATION SERVICE ====================
  function resolveLoginEmail(identifier) {
    const clean = String(identifier || '').trim().toLowerCase();
    if (!clean) return '';
    if (USERNAME_ALIASES[clean]) return USERNAME_ALIASES[clean];
    if (clean.includes('@')) return clean;
    return clean + '@mansala.ruh.ac.lk';
  }

  const Auth = {
    getCurrentUser: function () {
      return cachedUser;
    },

    getCurrentUserAsync: async function () {
      try {
        const sb = getClient();
        const { data: sessionRes } = await sb.auth.getSession();
        const session = sessionRes && sessionRes.session;
        if (!session || !session.user) {
          cachedUser = null;
          return null;
        }
        const { data: prof, error } = await sb
          .from('profiles')
          .select('*')
          .eq('id', session.user.id)
          .maybeSingle();

        if (error || !prof || prof.status !== 'Active') {
          cachedUser = null;
          if (prof && prof.status !== 'Active') {
            await sb.auth.signOut();
          }
          return null;
        }
        cachedUser = mapProfile(prof);
        return cachedUser;
      } catch (e) {
        console.warn('[Mansala] getCurrentUserAsync failed:', e);
        return null;
      }
    },

    login: async function (identifier, password) {
      const email = resolveLoginEmail(identifier);
      if (!email || !password) {
        return { success: false, error: 'Please enter both username/email and password.' };
      }
      try {
        const sb = getClient();
        const { data, error } = await sb.auth.signInWithPassword({ email, password });
        if (error || !data || !data.user) {
          return { success: false, error: (error && error.message) || 'Invalid credentials.' };
        }
        const { data: prof, error: profErr } = await sb
          .from('profiles')
          .select('*')
          .eq('id', data.user.id)
          .maybeSingle();

        if (profErr || !prof) {
          await sb.auth.signOut();
          return { success: false, error: 'Staff profile not found. Contact the administrator.' };
        }
        if (prof.status !== 'Active') {
          await sb.auth.signOut();
          return { success: false, error: 'This account has been suspended by an administrator.' };
        }

        cachedUser = mapProfile(prof);
        try {
          sessionStorage.setItem(WORKSPACE_KEY, cachedUser.role === 'admin' ? 'admin' : 'coordinator');
        } catch (e) {}

        return { success: true, user: cachedUser };
      } catch (err) {
        return { success: false, error: err.message || 'Sign-in failed. Please try again.' };
      }
    },

    logout: async function () {
      cachedUser = null;
      try {
        sessionStorage.removeItem(WORKSPACE_KEY);
      } catch (e) {}
      try {
        const sb = getClient();
        await sb.auth.signOut();
      } catch (e) {}
      window.location.href = 'login.html';
    },

    requireAuth: async function (requiredRole) {
      const user = await Auth.getCurrentUserAsync();
      if (!user) {
        window.location.href = 'login.html';
        return null;
      }
      if (requiredRole === 'admin' && user.role !== 'admin') {
        window.location.href = 'coordinator-dashboard.html';
        return null;
      }
      if (requiredRole === 'coordinator' && user.role !== 'coordinator' && user.role !== 'admin') {
        window.location.href = 'login.html';
        return null;
      }
      return user;
    },

    getActiveWorkspace: function () {
      try {
        return sessionStorage.getItem(WORKSPACE_KEY) || (cachedUser && cachedUser.role === 'admin' ? 'admin' : 'coordinator');
      } catch (e) {
        return 'admin';
      }
    },

    setActiveWorkspace: function (workspace) {
      const ws = workspace === 'coordinator' ? 'coordinator' : 'admin';
      try {
        sessionStorage.setItem(WORKSPACE_KEY, ws);
      } catch (e) {}
      return ws;
    }
  };

  // ==================== CACHE REFRESH HELPERS ====================
  async function refreshResources() {
    const sb = getClient();
    const { data, error } = await sb
      .from('learning_resources')
      .select('*')
      .order('created_at', { ascending: false });
    if (error) throw error;
    CACHE.resources = (data || []).map(mapResource);
    return CACHE.resources;
  }

  async function refreshQuizzes() {
    const sb = getClient();
    const { data, error } = await sb
      .from('quizzes')
      .select('*')
      .order('created_at', { ascending: false });
    if (error) throw error;
    CACHE.quizzes = (data || []).map(mapQuiz);
    return CACHE.quizzes;
  }

  async function refreshProjects() {
    const sb = getClient();
    const { data, error } = await sb
      .from('projects')
      .select('*')
      .order('created_at', { ascending: false });
    if (error) throw error;
    const rows = data || [];
    CACHE.projectsUpcoming = rows.filter(r => r.project_status === 'upcoming').map(mapUpcomingProject);
    CACHE.projectsPast = rows.filter(r => r.project_status === 'completed').map(mapPastProject);
    return { upcoming: CACHE.projectsUpcoming, past: CACHE.projectsPast };
  }

  async function refreshDonations() {
    const sb = getClient();
    const { data, error } = await sb
      .from('donations')
      .select('*')
      .order('created_at', { ascending: false });
    if (error) throw error;
    CACHE.donations = (data || []).map(mapDonation);
    return CACHE.donations;
  }

  async function refreshEnquiries() {
    const sb = getClient();
    const { data, error } = await sb
      .from('enquiries')
      .select('*')
      .order('created_at', { ascending: false });
    if (error) throw error;
    CACHE.enquiries = (data || []).map(mapEnquiry);
    return CACHE.enquiries;
  }

  async function refreshCoordinators() {
    const sb = getClient();
    const { data, error } = await sb
      .from('profiles')
      .select('*')
      .order('created_at', { ascending: true });
    if (error) throw error;
    CACHE.coordinators = (data || []).map(mapProfile);
    return CACHE.coordinators;
  }

  async function refreshActivity() {
    const sb = getClient();
    const { data, error } = await sb
      .from('activity_logs')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(100);
    if (error) throw error;
    CACHE.activity = (data || []).map(mapActivity);
    return CACHE.activity;
  }

  async function refreshSettings() {
    const sb = getClient();
    const { data, error } = await sb
      .from('system_settings')
      .select('*')
      .eq('id', 1)
      .maybeSingle();
    if (error) throw error;
    if (data) CACHE.settings = mapSettings(data);
    return CACHE.settings;
  }

  async function refreshVerifiedContributions(limit) {
    try {
      const sb = getClient();
      const { data, error } = await sb
        .from('verified_contributions')
        .select('id, donor_name, project_id, project_name, amount, donation_date, verified_at')
        .order('verified_at', { ascending: false })
        .limit(limit || 10);
      if (error) throw error;
      CACHE.verifiedContributions = (data || []).map(mapVerifiedContribution);
    } catch (err) {
      console.warn('[Mansala] Verified contributions refresh failed:', err && err.message ? err.message : err);
    }
    return CACHE.verifiedContributions;
  }

  // ==================== DATABASE SERVICE ====================
  const MansalaDB = {
    isReady: false,
    ready: null,

    getDb: function () {
      return Object.assign({}, CACHE);
    },

    syncPublic: async function () {
      try {
        await Promise.all([
          refreshResources(),
          refreshQuizzes(),
          refreshProjects(),
          refreshVerifiedContributions()
        ]);
        MansalaDB.isReady = true;
        window.dispatchEvent(new CustomEvent('mansala:dbready', { detail: { public: true } }));
      } catch (err) {
        console.warn('[Mansala] Public sync failed:', err.message || err);
        MansalaDB.isReady = true;
        window.dispatchEvent(new CustomEvent('mansala:dbready', { detail: { public: true, error: err.message } }));
      }
      return CACHE;
    },

    syncAll: async function (currentUser) {
      const user = currentUser || cachedUser;
      const tasks = [
        refreshResources(),
        refreshQuizzes(),
        refreshProjects(),
        refreshEnquiries(),
        refreshActivity(),
        refreshSettings(),
        refreshVerifiedContributions()
      ];
      if (user && user.role === 'admin') {
        tasks.push(refreshDonations(), refreshCoordinators());
      } else if (user) {
        tasks.push(refreshCoordinators());
      }
      const results = await Promise.allSettled(tasks);
      results.forEach(r => {
        if (r.status === 'rejected') {
          console.warn('[Mansala] Sync partial error:', r.reason && r.reason.message);
        }
      });
      MansalaDB.isReady = true;
      window.dispatchEvent(new CustomEvent('mansala:dbready', { detail: { public: false } }));
      return CACHE;
    },

    // ---------- RESOURCES ----------
    getResources: function (currentUser, options) {
      const opts = options || {};
      const list = CACHE.resources.slice();
      if (opts.public || !currentUser) {
        return list.filter(r => r.status === 'published');
      }
      if (currentUser.role === 'admin' && opts.workspace !== 'coordinator') {
        return list;
      }
      return list.filter(r => r.ownerId === currentUser.id);
    },

    saveResource: async function (currentUser, resourceData) {
      if (!currentUser) throw new Error('Authentication required.');
      const sb = getClient();
      const isNew = !resourceData.id;
      const targetId = isNew ? ('res-' + Date.now()) : resourceData.id;
      const existing = !isNew ? CACHE.resources.find(r => r.id === targetId) : null;

      if (!isNew && existing && currentUser.role === 'coordinator' && existing.ownerId !== currentUser.id) {
        throw new Error('Unauthorized: You can only modify learning resources created by your own account.');
      }

      let storagePath = existing ? (existing.storagePath || null) : null;
      let fileName = existing ? (existing.fileName || null) : null;
      let downloadUrl = (resourceData.externalUrl || '').trim() || (existing ? existing.downloadUrl : '');
      let sizeLabel = resourceData.size || (existing ? existing.size : '');

      const hasNewFileObj = resourceData.fileObj && (resourceData.fileObj instanceof Blob);
      const hasNewDataUrl = resourceData.fileData && String(resourceData.fileData).startsWith('data:');

      if (hasNewFileObj || hasNewDataUrl) {
        const uploaded = await MansalaFiles.uploadStudyMaterial(
          targetId,
          hasNewFileObj ? resourceData.fileObj : resourceData.fileData,
          resourceData.fileName || (hasNewFileObj ? resourceData.fileObj.name : (targetId + '.pdf')),
          resourceData.fileType
        );
        storagePath = uploaded.storagePath;
        fileName = uploaded.fileName;
        downloadUrl = uploaded.publicUrl;
        sizeLabel = sizeLabel || uploaded.sizeLabel;
      } else if (resourceData.fileAction === 'removed') {
        if (storagePath) {
          await sb.storage.from(STORAGE_BUCKETS.STUDY_MATERIALS).remove([storagePath]).catch(() => {});
        }
        storagePath = null;
        fileName = null;
        if (!resourceData.externalUrl) {
          downloadUrl = '';
        }
      } else if ((resourceData.externalUrl || '').trim()) {
        downloadUrl = resourceData.externalUrl.trim();
      }

      const subject = resourceData.subject || (existing ? existing.subject : 'Science');
      const type = resourceData.type || (existing ? existing.type : 'Notes');
      const topicsArr = Array.isArray(resourceData.topics)
        ? resourceData.topics
        : String(resourceData.topics || '').split(/\s+/).filter(Boolean);

      const rowPayload = {
        title: resourceData.title || (existing ? existing.title : 'Untitled Resource'),
        title_si: resourceData.titleSi !== undefined ? resourceData.titleSi : (existing ? existing.titleSi : ''),
        description: resourceData.desc !== undefined ? resourceData.desc : (existing ? existing.desc : ''),
        desc_si: resourceData.descSi !== undefined ? resourceData.descSi : (existing ? existing.descSi : ''),
        subject: subject,
        subject_key: resourceData.subjectKey || subjectKeyFromLabel(subject),
        type: type,
        type_key: resourceData.typeKey || typeKeyFromLabel(type),
        year: resourceData.year || (existing ? existing.year : ''),
        grade: resourceData.grade || (existing ? existing.grade : '11'),
        medium: resourceData.medium || (existing ? existing.medium : 'English'),
        size: sizeLabel || '',
        topics: topicsArr,
        download_url: downloadUrl || '#download',
        storage_path: storagePath,
        file_name: fileName,
        status: resourceData.status || (existing ? existing.status : 'published')
      };

      let savedRow;
      if (isNew) {
        const { data, error } = await sb
          .from('learning_resources')
          .insert(Object.assign({}, rowPayload, {
            id: targetId,
            owner_id: currentUser.id,
            owner_name: currentUser.name,
            date_added: todayISO()
          }))
          .select()
          .single();
        if (error) throw new Error(error.message);
        savedRow = data;
        await MansalaDB.logActivity(currentUser, 'resource_upload', `${currentUser.name} uploaded new resource: ${savedRow.title}`, `New ${savedRow.subject} ${savedRow.type} added to library.`);
      } else {
        const { data, error } = await sb
          .from('learning_resources')
          .update(rowPayload)
          .eq('id', targetId)
          .select()
          .single();
        if (error) throw new Error(error.message);
        savedRow = data;
        await MansalaDB.logActivity(currentUser, 'resource_update', `${currentUser.name} updated resource: ${savedRow.title}`, `Updated ${savedRow.subject} (${savedRow.type}).`);
      }

      await refreshResources();
      return mapResource(savedRow);
    },

    getResourceFile: async function (resourceId) {
      if (!resourceId) return null;
      const res = CACHE.resources.find(r => r.id === resourceId);
      if (res && res.downloadUrl && /^https?:\/\//i.test(res.downloadUrl)) {
        return {
          id: res.id,
          downloadUrl: res.downloadUrl,
          fileName: res.fileName || (res.title + '.pdf'),
          storagePath: res.storagePath || ''
        };
      }
      return null;
    },

    deleteResource: async function (currentUser, resourceId) {
      const sb = getClient();
      const target = CACHE.resources.find(r => r.id === resourceId);
      if (target && currentUser && currentUser.role === 'coordinator' && target.ownerId !== currentUser.id) {
        throw new Error('Unauthorized: You can only delete your own resources.');
      }
      const { error } = await sb.from('learning_resources').delete().eq('id', resourceId);
      if (error) throw new Error(error.message);
      if (target && target.storagePath) {
        await sb.storage.from(STORAGE_BUCKETS.STUDY_MATERIALS).remove([target.storagePath]).catch(() => {});
      }
      await refreshResources();
      await MansalaDB.logActivity(currentUser, 'resource_delete', `${currentUser ? currentUser.name : 'Staff'} deleted resource: ${target ? target.title : resourceId}`, 'Removed from Study Hub library.');
      return true;
    },

    toggleResourceStatus: async function (currentUser, resourceId) {
      const sb = getClient();
      const target = CACHE.resources.find(r => r.id === resourceId);
      if (!target) throw new Error('Resource not found.');
      if (currentUser && currentUser.role === 'coordinator' && target.ownerId !== currentUser.id) {
        throw new Error('Unauthorized.');
      }
      const nextStatus = target.status === 'published' ? 'draft' : 'published';
      const { data, error } = await sb
        .from('learning_resources')
        .update({ status: nextStatus })
        .eq('id', resourceId)
        .select()
        .single();
      if (error) throw new Error(error.message);
      await refreshResources();
      await MansalaDB.logActivity(currentUser, 'resource_status', `${currentUser ? currentUser.name : 'Staff'} set ${target.title} to ${nextStatus}`, 'Status updated.');
      return mapResource(data);
    },

    // ---------- QUIZZES ----------
    getQuizzes: function (currentUser, options) {
      const opts = options || {};
      const list = CACHE.quizzes.slice();
      if (opts.public || !currentUser) {
        return list.filter(q => q.status === 'published');
      }
      if (currentUser.role === 'admin' && opts.workspace !== 'coordinator') {
        return list;
      }
      return list.filter(q => q.ownerId === currentUser.id);
    },

    saveQuiz: async function (currentUser, quizData) {
      if (!currentUser) throw new Error('Authentication required.');
      const sb = getClient();
      const isNew = !quizData.id;
      const targetId = isNew ? ('quiz-' + Date.now()) : quizData.id;
      const existing = !isNew ? CACHE.quizzes.find(q => q.id === targetId) : null;

      if (!isNew && existing && currentUser.role === 'coordinator' && existing.ownerId !== currentUser.id) {
        throw new Error('Unauthorized: You can only modify quizzes created by your own account.');
      }

      const subject = quizData.subject || (existing ? existing.subject : 'Science');
      const questions = Array.isArray(quizData.questions) ? quizData.questions : (existing ? existing.questions : []);
      const difficulty = quizData.difficulty || (existing ? existing.difficulty : 'Medium');

      const payload = {
        title: quizData.title || (existing ? existing.title : 'Untitled Quiz'),
        title_si: quizData.titleSi !== undefined ? quizData.titleSi : (existing ? existing.titleSi : ''),
        topic: quizData.topic !== undefined ? quizData.topic : (existing ? existing.topic : ''),
        topic_si: quizData.topicSi !== undefined ? quizData.topicSi : (existing ? existing.topicSi : ''),
        description: quizData.desc !== undefined ? quizData.desc : (existing ? existing.desc : ''),
        desc_si: quizData.descSi !== undefined ? quizData.descSi : (existing ? existing.descSi : ''),
        subject: subject,
        subject_key: quizData.subjectKey || subjectKeyFromLabel(subject),
        grade: quizData.grade || (existing ? existing.grade : 'Grade 10 & 11'),
        difficulty: difficulty,
        difficulty_badge: quizData.difficultyBadge || difficultyBadgeFor(difficulty),
        duration: parseInt(String(quizData.duration || '').replace(/[^0-9]/g, ''), 10) || 0,
        questions_count: questions.length,
        questions: questions,
        status: quizData.status || (existing ? existing.status : 'draft')
      };

      let savedRow;
      if (isNew) {
        const { data, error } = await sb
          .from('quizzes')
          .insert(Object.assign({}, payload, {
            id: targetId,
            owner_id: currentUser.id,
            owner_name: currentUser.name,
            date_added: todayISO()
          }))
          .select()
          .single();
        if (error) throw new Error(error.message);
        savedRow = data;
        await MansalaDB.logActivity(currentUser, 'quiz_create', `${currentUser.name} created quiz: ${savedRow.title}`, `${questions.length} question(s) saved.`);
      } else {
        const { data, error } = await sb
          .from('quizzes')
          .update(payload)
          .eq('id', targetId)
          .select()
          .single();
        if (error) throw new Error(error.message);
        savedRow = data;
        await MansalaDB.logActivity(currentUser, 'quiz_update', `${currentUser.name} updated quiz: ${savedRow.title}`, `${questions.length} question(s).`);
      }

      await refreshQuizzes();
      return mapQuiz(savedRow);
    },

    deleteQuiz: async function (currentUser, quizId) {
      const sb = getClient();
      const target = CACHE.quizzes.find(q => q.id === quizId);
      if (target && currentUser && currentUser.role === 'coordinator' && target.ownerId !== currentUser.id) {
        throw new Error('Unauthorized.');
      }
      const { error } = await sb.from('quizzes').delete().eq('id', quizId);
      if (error) throw new Error(error.message);
      await refreshQuizzes();
      await MansalaDB.logActivity(currentUser, 'quiz_delete', `${currentUser ? currentUser.name : 'Staff'} deleted quiz: ${target ? target.title : quizId}`, 'Removed from Quizzes hub.');
      return true;
    },

    toggleQuizStatus: async function (currentUser, quizId) {
      const sb = getClient();
      const target = CACHE.quizzes.find(q => q.id === quizId);
      if (!target) throw new Error('Quiz not found.');
      if (currentUser && currentUser.role === 'coordinator' && target.ownerId !== currentUser.id) {
        throw new Error('Unauthorized.');
      }
      const nextStatus = target.status === 'published' ? 'draft' : 'published';
      const { data, error } = await sb
        .from('quizzes')
        .update({ status: nextStatus })
        .eq('id', quizId)
        .select()
        .single();
      if (error) throw new Error(error.message);
      await refreshQuizzes();
      await MansalaDB.logActivity(currentUser, 'quiz_status', `${currentUser ? currentUser.name : 'Staff'} set quiz ${target.title} to ${nextStatus}`, 'Status updated.');
      return mapQuiz(data);
    },

    // ---------- ENQUIRIES ----------
    getEnquiries: function (currentUser, options) {
      const opts = options || {};
      const list = CACHE.enquiries.slice();
      if (!currentUser) return [];
      if (currentUser.role === 'admin' && opts.workspace !== 'coordinator') return list;
      return list.filter(e => e.assignedCoordinatorId === currentUser.id);
    },

    submitEnquiry: async function (enquiryData) {
      const sb = getClient();
      const newId = 'enq-' + Date.now();
      const payload = {
        id: newId,
        sender_name: enquiryData.senderName || enquiryData.name || 'Anonymous',
        sender_email: enquiryData.senderEmail || enquiryData.email || '',
        subject: enquiryData.subject || 'General Inquiry',
        category: enquiryData.category || 'General Inquiry',
        subject_area: enquiryData.subjectArea || 'General',
        received_date: todayISO(),
        status: 'Pending',
        message: enquiryData.message || ''
      };
      const { error } = await sb.from('enquiries').insert(payload);
      if (error) throw new Error(error.message);
      return {
        id: newId,
        senderName: payload.sender_name,
        senderEmail: payload.sender_email,
        subject: payload.subject,
        category: payload.category,
        status: 'Pending',
        receivedDate: payload.received_date
      };
    },

    updateEnquiryStatus: async function (currentUser, enquiryId, status) {
      const sb = getClient();
      const { data, error } = await sb
        .from('enquiries')
        .update({ status })
        .eq('id', enquiryId)
        .select()
        .single();
      if (error) throw new Error(error.message);
      await refreshEnquiries();
      await MansalaDB.logActivity(currentUser, 'enquiry_update', `${currentUser ? currentUser.name : 'Staff'} marked enquiry as ${status}`, `ID: ${enquiryId}`);
      return mapEnquiry(data);
    },

    deleteEnquiry: async function (currentUser, enquiryId) {
      const sb = getClient();
      const { error } = await sb.from('enquiries').delete().eq('id', enquiryId);
      if (error) throw new Error(error.message);
      await refreshEnquiries();
      await MansalaDB.logActivity(currentUser, 'enquiry_delete', `${currentUser ? currentUser.name : 'Admin'} deleted enquiry #${enquiryId}`, 'Removed from Help Desk queue.');
      return true;
    },

    // ---------- COORDINATORS (via Edge Function) ----------
    getCoordinators: function () {
      const coords = CACHE.coordinators.filter(u => u.role === 'coordinator');
      return coords.map(u => {
        const resCount = CACHE.resources.filter(r => r.ownerId === u.id).length;
        const quizCount = CACHE.quizzes.filter(q => q.ownerId === u.id).length;
        return Object.assign({}, u, {
          resourcesCount: resCount,
          quizzesCount: quizCount
        });
      });
    },

    _invokeManageCoordinators: async function (body) {
      const sb = getClient();
      const { data: sessionRes } = await sb.auth.getSession();
      const token = sessionRes && sessionRes.session && sessionRes.session.access_token;
      if (!token) throw new Error('Admin session expired. Please sign in again.');

      const res = await fetch(`${window.MANSALA_SUPABASE_CONFIG.url}/functions/v1/manage-coordinators`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          apikey: window.MANSALA_SUPABASE_CONFIG.publishableKey,
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify(body)
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || `Request failed (${res.status})`);
      }
      return data;
    },

    createCoordinator: async function (currentUser, coordinatorData) {
      if (!currentUser || currentUser.role !== 'admin') throw new Error('Admin privileges required.');
      const result = await MansalaDB._invokeManageCoordinators({
        action: 'create',
        payload: coordinatorData
      });
      await refreshCoordinators();
      await MansalaDB.logActivity(currentUser, 'coordinator_create', `${currentUser.name} created coordinator account: ${coordinatorData.name}`, `Assigned subject: ${coordinatorData.assignedSubject || 'Science & Mathematics'}`);
      return mapProfile(result.user);
    },

    updateCoordinator: async function (currentUser, coordinatorId, updates) {
      if (!currentUser || currentUser.role !== 'admin') throw new Error('Admin privileges required.');
      const result = await MansalaDB._invokeManageCoordinators({
        action: 'update',
        id: coordinatorId,
        payload: updates
      });
      await refreshCoordinators();
      await MansalaDB.logActivity(currentUser, 'coordinator_update', `${currentUser.name} updated coordinator account`, `ID: ${coordinatorId}`);
      return mapProfile(result.user);
    },

    deleteCoordinator: async function (currentUser, coordinatorId) {
      if (!currentUser || currentUser.role !== 'admin') throw new Error('Admin privileges required.');
      await MansalaDB._invokeManageCoordinators({
        action: 'delete',
        id: coordinatorId
      });
      await refreshCoordinators();
      await MansalaDB.logActivity(currentUser, 'coordinator_delete', `${currentUser.name} deleted coordinator account`, `ID: ${coordinatorId}`);
      return true;
    },

    // ---------- ACTIVITY LOGS ----------
    getActivityLog: function (currentUser, options) {
      const limit = (options && options.limit) || 50;
      return CACHE.activity.slice(0, limit);
    },

    logActivity: async function (currentUser, actionType, title, description) {
      try {
        const sb = getClient();
        const { error } = await sb.from('activity_logs').insert({
          id: 'act-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6),
          actor_id: currentUser && currentUser.id ? currentUser.id : null,
          actor_name: currentUser && currentUser.name ? currentUser.name : 'System',
          actor_role: currentUser && currentUser.role ? currentUser.role : 'system',
          action_type: actionType || 'system',
          title: title || '',
          description: description || ''
        });
        if (!error) {
          await refreshActivity();
        }
      } catch (e) {
        // Non-fatal
      }
    },

    // ---------- ANALYTICS ----------
    getAnalytics: function (currentUser, workspace) {
      const resources = CACHE.resources;
      const quizzes = CACHE.quizzes;
      const enquiries = CACHE.enquiries;
      const users = CACHE.coordinators;

      if (currentUser && currentUser.role === 'admin' && workspace !== 'coordinator') {
        const donations = CACHE.donations;
        const upcomingProjects = CACHE.projectsUpcoming;
        const totalFundsRaised = upcomingProjects.reduce((sum, p) => sum + (Number(p.raisedAmount) || 0), 0);
        const pendingDonations = donations.filter(d => (d.status || '').toLowerCase() === 'pending').length;

        return {
          totalResources: resources.length,
          publishedResources: resources.filter(r => r.status === 'published').length,
          draftResources: resources.filter(r => r.status === 'draft').length,
          scienceResources: resources.filter(r => (r.subject || '').toLowerCase() === 'science').length,
          mathsResources: resources.filter(r => (r.subject || '').toLowerCase() === 'mathematics').length,
          totalQuizzes: quizzes.length,
          publishedQuizzes: quizzes.filter(q => q.status === 'published').length,
          totalQuestions: quizzes.reduce((acc, q) => acc + (q.questions ? q.questions.length : 0), 0),
          upcomingProjects: upcomingProjects.length,
          totalFundsRaised: totalFundsRaised,
          pendingDonations: pendingDonations,
          totalCoordinators: users.filter(u => u.role === 'coordinator').length,
          totalEnquiries: enquiries.length,
          pendingEnquiries: enquiries.filter(e => (e.status || '').toLowerCase() === 'pending').length,
          resolvedEnquiries: enquiries.filter(e => (e.status || '').toLowerCase() === 'resolved').length
        };
      }

      const uid = currentUser ? currentUser.id : '';
      const myRes = resources.filter(r => r.ownerId === uid);
      const myQuiz = quizzes.filter(q => q.ownerId === uid);
      const myEnq = enquiries.filter(e => e.assignedCoordinatorId === uid);

      return {
        totalResources: myRes.length,
        publishedResources: myRes.filter(r => r.status === 'published').length,
        draftResources: myRes.filter(r => r.status === 'draft').length,
        totalQuizzes: myQuiz.length,
        publishedQuizzes: myQuiz.filter(q => q.status === 'published').length,
        totalQuestions: myQuiz.reduce((acc, q) => acc + (q.questions ? q.questions.length : 0), 0),
        totalEnquiries: myEnq.length,
        pendingEnquiries: myEnq.filter(e => (e.status || '').toLowerCase() === 'pending').length,
        resolvedEnquiries: myEnq.filter(e => (e.status || '').toLowerCase() === 'resolved').length
      };
    },

    // ---------- PROJECTS (UPCOMING & COMPLETED) ----------
    getUpcomingProjects: function (currentUser, options) {
      if (currentUser && currentUser.role === 'coordinator' && !(options && options.public)) {
        return [];
      }
      return CACHE.projectsUpcoming.slice();
    },

    getPastProjects: function (currentUser, options) {
      if (currentUser && currentUser.role === 'coordinator' && !(options && options.public)) {
        return [];
      }
      return CACHE.projectsPast.slice();
    },

    saveUpcomingProject: async function (currentUser, projectData) {
      const sb = getClient();
      const isNew = !projectData.id;
      const targetId = isNew ? ('proj-' + Date.now()) : projectData.id;
      const existing = !isNew ? CACHE.projectsUpcoming.find(p => p.id === targetId) : null;

      const cat = projectData.category || (existing ? existing.category : 'seminar');
      const labels = categoryLabels(cat);
      let numTarget = Number(projectData.targetStudents) || 0;
      if (!numTarget && projectData.beneficiaryText) {
        const m = String(projectData.beneficiaryText).match(/\d+/);
        if (m) numTarget = parseInt(m[0], 10);
      }
      if (!numTarget) numTarget = existing ? existing.targetStudents : 150;

      const benText = projectData.beneficiaryText || `${numTarget} Students Target`;
      const benShort = projectData.beneficiaryShort || `${numTarget} Beneficiaries`;

      let coverImg = projectData.coverImg !== undefined ? projectData.coverImg : (existing ? existing.coverImg : '');
      if (coverImg && coverImg.startsWith('data:image/')) {
        coverImg = await MansalaFiles.uploadProjectImage('upcoming', coverImg);
      }

      const payload = {
        project_status: 'upcoming',
        category: cat,
        category_label: projectData.categoryLabel || labels.en,
        category_label_si: projectData.categoryLabelSi || labels.si,
        school_name: projectData.schoolName || (existing ? existing.schoolName : ''),
        school_name_si: projectData.schoolNameSi || projectData.school_si || (existing ? existing.schoolNameSi : ''),
        town: projectData.town || (existing ? existing.town : ''),
        district: projectData.district || (existing ? existing.district : ''),
        event_date: projectData.date || (existing ? existing.date : ''),
        target_students: numTarget,
        beneficiary_text: benText,
        beneficiary_text_si: projectData.beneficiaryTextSi || benText,
        beneficiary_short: benShort,
        beneficiary_short_si: projectData.beneficiaryShortSi || benShort,
        subject: projectData.subject || (existing ? existing.subject : ''),
        subject_si: projectData.subjectSi || (existing ? existing.subjectSi : ''),
        target_amount: Number(projectData.targetAmount) || 0,
        raised_amount: Number(projectData.raisedAmount !== undefined ? projectData.raisedAmount : (existing ? existing.raisedAmount : 0)) || 0,
        description: projectData.description || (existing ? existing.description : ''),
        description_si: projectData.descriptionSi || (existing ? existing.descriptionSi : ''),
        cover_img: coverImg || ''
      };

      let saved;
      if (isNew) {
        const { data, error } = await sb.from('projects').insert(Object.assign({}, payload, { id: targetId })).select().single();
        if (error) throw new Error(error.message);
        saved = data;
        await MansalaDB.logActivity(currentUser, 'project_create', `${currentUser ? currentUser.name : 'Admin'} created upcoming project: ${saved.school_name}`, `Target: Rs. ${saved.target_amount}`);
      } else {
        const { data, error } = await sb.from('projects').update(payload).eq('id', targetId).select().single();
        if (error) throw new Error(error.message);
        saved = data;
        await MansalaDB.logActivity(currentUser, 'project_update', `${currentUser ? currentUser.name : 'Admin'} updated upcoming project: ${saved.school_name}`, `Raised: Rs. ${saved.raised_amount}`);
      }

      await refreshProjects();
      return mapUpcomingProject(saved);
    },

    deleteUpcomingProject: async function (currentUser, projectId) {
      const sb = getClient();
      const target = CACHE.projectsUpcoming.find(p => p.id === projectId);
      const { error } = await sb.from('projects').delete().eq('id', projectId);
      if (error) throw new Error(error.message);
      await refreshProjects();
      await MansalaDB.logActivity(currentUser, 'project_delete', `${currentUser ? currentUser.name : 'Admin'} deleted project: ${target ? target.schoolName : projectId}`, 'Removed from upcoming campaigns.');
      return true;
    },

    markProjectCompleted: async function (currentUser, projectId, completionData) {
      const sb = getClient();
      const upcoming = CACHE.projectsUpcoming.find(p => p.id === projectId);
      if (!upcoming) throw new Error('Upcoming project not found.');
      const c = completionData || {};
      const cat = c.category || upcoming.category || 'seminar';
      const labels = categoryLabels(cat);

      let reached = Number(c.studentsReached) || upcoming.targetStudents || 150;
      if (!reached && c.beneficiaryText) {
        const m = String(c.beneficiaryText).match(/\d+/);
        if (m) reached = parseInt(m[0], 10);
      }

      let coverImg = c.coverImg || upcoming.coverImg || 'https://images.unsplash.com/photo-1577896851231-70ef18881754?w=800&auto=format&fit=crop&q=80';
      if (coverImg && coverImg.startsWith('data:image/')) {
        coverImg = await MansalaFiles.uploadProjectImage('completed', coverImg);
      }

      const rawGallery = Array.isArray(c.gallery) && c.gallery.length > 0
        ? c.gallery
        : [{ url: coverImg, caption: 'Volunteers and beneficiaries during mission delivery.' }];

      const gallery = [];
      for (const item of rawGallery) {
        if (item && item.url && item.url.startsWith('data:image/')) {
          const uploadedUrl = await MansalaFiles.uploadProjectImage('gallery', item.url);
          gallery.push({ url: uploadedUrl, caption: item.caption || '' });
        } else if (item && item.url) {
          gallery.push(item);
        }
      }

      const { data, error } = await sb
        .from('projects')
        .update({
          project_status: 'completed',
          category: cat,
          category_label: c.categoryLabel || upcoming.categoryLabel || labels.en,
          category_label_si: c.categoryLabelSi || upcoming.categoryLabelSi || labels.si,
          school_name: c.schoolName || upcoming.schoolName,
          school_name_si: c.schoolNameSi || upcoming.schoolNameSi || '',
          town: c.town || upcoming.town || upcoming.district,
          district: c.district || upcoming.district,
          event_date: c.dateHeld || upcoming.date || todayISO(),
          target_students: reached,
          beneficiary_text: c.beneficiaryText || upcoming.beneficiaryText || `${reached} Beneficiaries Reached`,
          beneficiary_text_si: c.beneficiaryTextSi || upcoming.beneficiaryTextSi || '',
          beneficiary_short: c.beneficiaryShort || upcoming.beneficiaryShort || `${reached} Beneficiaries`,
          beneficiary_short_si: c.beneficiaryShortSi || upcoming.beneficiaryShortSi || '',
          subject: c.subjectFocus || upcoming.subject || '',
          subject_si: c.subjectFocusSi || upcoming.subjectSi || '',
          summary: c.summary || upcoming.description || '',
          summary_si: c.summarySi || upcoming.descriptionSi || '',
          full_narrative: c.fullNarrative || c.summary || upcoming.description || '',
          full_narrative_si: c.fullNarrativeSi || upcoming.descriptionSi || '',
          volunteer_team: c.volunteerTeam || upcoming.volunteerTeam || 'Faculty of Science Volunteer Team',
          cover_img: coverImg,
          gallery: gallery
        })
        .eq('id', projectId)
        .select()
        .single();

      if (error) throw new Error(error.message);
      await refreshProjects();
      await MansalaDB.logActivity(currentUser, 'project_completed', `${currentUser ? currentUser.name : 'Admin'} completed project: ${upcoming.schoolName}`, 'Moved to completed showcase.');
      return mapPastProject(data);
    },

    // Alias for admin-dashboard.html line 3739
    completeUpcomingProject: async function (currentUser, projectId, completionData) {
      return await MansalaDB.markProjectCompleted(currentUser, projectId, completionData);
    },

    savePastProject: async function (currentUser, projectData) {
      const sb = getClient();
      const isNew = !projectData.id;
      const targetId = isNew ? ('past-' + Date.now()) : projectData.id;
      const existing = !isNew ? CACHE.projectsPast.find(p => p.id === targetId) : null;

      const cat = projectData.category || (existing ? existing.category : 'seminar');
      const labels = categoryLabels(cat);
      let reached = Number(projectData.studentsReached) || 0;
      if (!reached && projectData.beneficiaryText) {
        const m = String(projectData.beneficiaryText).match(/\d+/);
        if (m) reached = parseInt(m[0], 10);
      }
      if (!reached) reached = existing ? existing.studentsReached : 150;

      let coverImg = projectData.coverImg !== undefined ? projectData.coverImg : (existing ? existing.coverImg : '');
      if (coverImg && coverImg.startsWith('data:image/')) {
        coverImg = await MansalaFiles.uploadProjectImage('completed', coverImg);
      }

      const rawGallery = Array.isArray(projectData.gallery) ? projectData.gallery : (existing ? existing.gallery : []);
      const gallery = [];
      for (const item of rawGallery) {
        if (item && item.url && item.url.startsWith('data:image/')) {
          const uploadedUrl = await MansalaFiles.uploadProjectImage('gallery', item.url);
          gallery.push({ url: uploadedUrl, caption: item.caption || '' });
        } else if (item && item.url) {
          gallery.push(item);
        }
      }

      const payload = {
        project_status: 'completed',
        category: cat,
        category_label: projectData.categoryLabel || labels.en,
        category_label_si: projectData.categoryLabelSi || labels.si,
        school_name: projectData.schoolName || (existing ? existing.schoolName : ''),
        school_name_si: projectData.schoolNameSi || projectData.school_si || (existing ? existing.schoolNameSi : ''),
        town: projectData.town || (existing ? existing.town : ''),
        district: projectData.district || (existing ? existing.district : ''),
        event_date: projectData.dateHeld || (existing ? existing.dateHeld : ''),
        target_students: reached,
        beneficiary_text: projectData.beneficiaryText || `${reached} Beneficiaries Reached`,
        beneficiary_text_si: projectData.beneficiaryTextSi || '',
        beneficiary_short: projectData.beneficiaryShort || `${reached} Beneficiaries`,
        beneficiary_short_si: projectData.beneficiaryShortSi || '',
        subject: projectData.subjectFocus || (existing ? existing.subjectFocus : ''),
        subject_si: projectData.subjectFocusSi || (existing ? existing.subjectFocusSi : ''),
        summary: projectData.summary || (existing ? existing.summary : ''),
        summary_si: projectData.summarySi || (existing ? existing.summarySi : ''),
        full_narrative: projectData.fullNarrative || projectData.summary || (existing ? existing.fullNarrative : ''),
        full_narrative_si: projectData.fullNarrativeSi || (existing ? existing.fullNarrativeSi : ''),
        volunteer_team: projectData.volunteerTeam || (existing ? existing.volunteerTeam : 'Faculty of Science Volunteer Team'),
        cover_img: coverImg || '',
        gallery: gallery
      };

      let saved;
      if (isNew) {
        const { data, error } = await sb.from('projects').insert(Object.assign({}, payload, { id: targetId })).select().single();
        if (error) throw new Error(error.message);
        saved = data;
        await MansalaDB.logActivity(currentUser, 'past_project_create', `${currentUser ? currentUser.name : 'Admin'} added past project recap: ${saved.school_name}`, `Held on ${saved.event_date}`);
      } else {
        const { data, error } = await sb.from('projects').update(payload).eq('id', targetId).select().single();
        if (error) throw new Error(error.message);
        saved = data;
        await MansalaDB.logActivity(currentUser, 'past_project_update', `${currentUser ? currentUser.name : 'Admin'} updated completed project: ${saved.school_name}`, 'Recap and gallery updated.');
      }

      await refreshProjects();
      return mapPastProject(saved);
    },

    deletePastProject: async function (currentUser, projectId) {
      const sb = getClient();
      const target = CACHE.projectsPast.find(p => p.id === projectId);
      const { error } = await sb.from('projects').delete().eq('id', projectId);
      if (error) throw new Error(error.message);
      await refreshProjects();
      await MansalaDB.logActivity(currentUser, 'past_project_delete', `${currentUser ? currentUser.name : 'Admin'} removed past project: ${target ? target.schoolName : projectId}`, 'Removed from completed showcase.');
      return true;
    },

    // ---------- DONATIONS (with private slip storage + atomic DB trigger) ----------
    getDonations: function (currentUser) {
      if (!currentUser || currentUser.role !== 'admin') return [];
      return CACHE.donations.slice();
    },

    getVerifiedContributions: function (limit) {
      const n = Number(limit) > 0 ? Number(limit) : 10;
      return CACHE.verifiedContributions.slice(0, n);
    },

    getDonationSlipUrl: MansalaFiles.getDonationSlipUrl,

    submitDonation: async function (donationData) {
      const sb = getClient();
      const newId = 'don-' + Date.now();
      const refCode = donationData.reference || ('MANSALA-TXN-' + Math.floor(100000 + Math.random() * 900000));

      let slipPath = null;
      let slipUrl = '';
      if (donationData.slipFile) {
        const uploaded = await MansalaFiles.uploadDonationSlip(newId, donationData.slipFile);
        slipPath = uploaded.slipPath;
      } else if (donationData.slipUrl && String(donationData.slipUrl).startsWith('data:')) {
        const uploaded = await MansalaFiles.uploadDonationSlip(newId, donationData.slipUrl);
        slipPath = uploaded.slipPath;
      } else if (donationData.slipUrl) {
        slipUrl = donationData.slipUrl;
      }

      const payload = {
        id: newId,
        donor_name: donationData.donorName || 'Anonymous Donor',
        email: String(donationData.email || '').trim(),
        phone: String(donationData.phone || donationData.contact || '').trim(),
        project_id: donationData.projectId || 'general',
        project_name: donationData.projectName || 'General Outreach & Seminar Fund',
        amount: Math.max(0, Number(donationData.amount) || 0),
        payment_method: donationData.paymentMethod || 'Bank Transfer / Slip Upload',
        reference: refCode,
        donation_date: donationData.date || todayISO(),
        slip_path: slipPath,
        slip_url: slipUrl,
        notes: donationData.notes || '',
        status: 'pending'
      };

      const { error } = await sb.from('donations').insert(payload);
      if (error) throw new Error(error.message);

      return {
        id: newId,
        reference: refCode,
        donorName: payload.donor_name,
        projectId: payload.project_id,
        projectName: payload.project_name,
        status: 'pending'
      };
    },

    updateDonationStatus: async function (currentUser, donationId, newStatus, adminNotes, verifiedAmount) {
      if (!currentUser || currentUser.role !== 'admin') throw new Error('Admin privileges required.');
      const sb = getClient();
      const target = CACHE.donations.find(d => d.id === donationId);
      if (!target) throw new Error('Donation record not found.');

      const finalAmount = (verifiedAmount !== undefined && verifiedAmount !== null && !isNaN(Number(verifiedAmount)) && Number(verifiedAmount) > 0)
        ? Number(verifiedAmount)
        : Number(target.amount) || 0;

      if (newStatus === 'approved' && finalAmount <= 0) {
        throw new Error('Verified amount must be greater than 0 before approving.');
      }

      const { data, error } = await sb
        .from('donations')
        .update({
          status: newStatus,
          amount: finalAmount,
          admin_notes: adminNotes !== undefined ? String(adminNotes) : (target.adminNotes || ''),
          verified_by: currentUser.name || 'Administrator',
          verified_date: todayISO()
        })
        .eq('id', donationId)
        .select()
        .single();

      if (error) throw new Error(error.message);

      // Refresh donations, projects, and public verified contributions so triggers reflect immediately
      await Promise.all([refreshDonations(), refreshProjects(), refreshVerifiedContributions()]);
      await MansalaDB.logActivity(
        currentUser,
        'donation_' + newStatus,
        `${currentUser.name} ${newStatus} donation #${donationId}`,
        `Donor: ${target.donorName}, Amount: Rs. ${finalAmount.toLocaleString()}`
      );
      return mapDonation(data);
    },

    deleteDonation: async function (currentUser, donationId) {
      if (!currentUser || currentUser.role !== 'admin') throw new Error('Admin privileges required.');
      const sb = getClient();
      const target = CACHE.donations.find(d => d.id === donationId);
      const { error } = await sb.from('donations').delete().eq('id', donationId);
      if (error) throw new Error(error.message);
      if (target && target.slipPath) {
        await sb.storage.from(STORAGE_BUCKETS.DONATION_SLIPS).remove([target.slipPath]).catch(() => {});
      }
      // Refresh donations, projects, and public verified contributions so triggers reflect immediately
      await Promise.all([refreshDonations(), refreshProjects(), refreshVerifiedContributions()]);
      await MansalaDB.logActivity(
        currentUser,
        'donation_delete',
        `${currentUser.name} deleted donation #${donationId}`,
        target ? `Donor: ${target.donorName}` : 'Removed.'
      );
      return true;
    },

    // ---------- SETTINGS ----------
    getSettings: function () {
      return Object.assign({}, CACHE.settings);
    },

    saveSettings: async function (currentUser, newSettings) {
      if (!currentUser || currentUser.role !== 'admin') throw new Error('Admin privileges required.');
      const sb = getClient();
      const payload = {
        id: 1,
        notification_email: newSettings.notificationEmail || CACHE.settings.notificationEmail,
        director_email: newSettings.directorEmail || CACHE.settings.directorEmail,
        allow_coordinator_self_publish: newSettings.allowCoordinatorSelfPublish !== undefined
          ? Boolean(newSettings.allowCoordinatorSelfPublish)
          : CACHE.settings.allowCoordinatorSelfPublish,
        public_resources_visible: newSettings.publicResourcesVisible !== undefined
          ? Boolean(newSettings.publicResourcesVisible)
          : CACHE.settings.publicResourcesVisible
      };
      const { data, error } = await sb
        .from('system_settings')
        .upsert(payload, { onConflict: 'id' })
        .select()
        .single();
      if (error) throw new Error(error.message);
      CACHE.settings = mapSettings(data);
      await MansalaDB.logActivity(currentUser, 'settings_update', `${currentUser.name} updated programme settings`, 'Email and publishing preferences saved.');
      return CACHE.settings;
    },

    resetToSeed: function () {
      console.warn('[Mansala] resetToSeed is disabled for live Supabase database.');
    }
  };

  window.MansalaFiles = MansalaFiles;
  window.MansalaAuth = Auth;
  window.MansalaDB = MansalaDB;

  window.escapeHtml = function escapeHtml(str) {
    if (str === null || str === undefined) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  };

  // Auto-hydrate public collections on public pages (dashboards call syncAll explicitly after auth)
  const path = (window.location && window.location.pathname) || '';
  const isStaffPage = /\/(admin-dashboard|coordinator-dashboard|login)\.html/i.test(path);
  if (!isStaffPage && window.mansalaSupabase) {
    MansalaDB.ready = MansalaDB.syncPublic();
  } else {
    MansalaDB.ready = Promise.resolve(CACHE);
  }
})();
