/**
 * The physics worker messages' types, in ranges by switch: 0-199 the engine (the worker itself),
 * 200-399 the world and its queries, 400-599 rigid bodies, 600-799 colliders, 800-999 joints,
 * 1000-1199 multibody joints. A number never changes meaning: a new message takes a new one.
 * @internal
 */
export enum PhysicsProtocolType {
  ERROR = 0,

  // ENGINE
  INIT_PHYSICS = 1,
  TAKE_SNAPSHOT = 2,
  RESTORE_SNAPSHOT = 3,
  STEP = 4,
  /** Replaces the set of rigid bodies/colliders whose live state the worker mirrors into
   * the debug-state buffer after every step. Empty sets = tracking off, nothing allocated
   * and nothing written. WORKER_THREAD only — MAIN_THREAD reads the *Sync state getters
   * directly. Lives in the ENGINE range (not WORLD) because it needs the worker's own
   * engAPI/buffer module state, which the WORLD switchboard doesn't receive. */
  SET_DEBUG_STATE_TRACKING = 5,
  /** Round-trip ordering barrier: the worker replies immediately, so the reply arrives only
   * after every message posted before it has been handled. */
  FLUSH = 6,
  /** One-way: sets the worker's PhysicsState.stepStatsEnabled (setPhysicsStepStatsEnabled).
   * The worker's state outlives world resets, so it is sent once per change. */
  SET_STEP_STATS = 7,
  // p102
  /** One-way: sets (or clears) the current world's bounds, which the backend checks after
   * every step. In the ENGINE range because it calls the worker's engAPI, which the WORLD
   * switchboard doesn't receive. A new world starts without, so it's sent after each one. */
  SET_WORLD_BOUNDS = 8,
  CREATE_WORLD = 100,
  DELETE_WORLD = 101,
  /** Worker -> main thread unsolicited push of the hot-path transform buffer (MESSAGE_BATCH fallback only). */
  TRANSFORMS_PUSH = 102,
  /** Worker -> main thread unsolicited push of collision/contact-force events, only sent when at least one occurred that step. */
  EVENTS_PUSH = 103,
  /** Unsolicited per-step push of the debug-state buffer (MESSAGE_BATCH fallback only,
   * and only while SET_DEBUG_STATE_TRACKING has a non-empty set). */
  DEBUG_STATE_PUSH = 104,

  // WORLD >= 200 && WORLD < 400
  WORLD_GET_GRAVITY = 200,
  WORLD_SET_GRAVITY = 201,
  WORLD_FREE = 202,
  WORLD_PROPAGATE_POSITIONS = 203,
  WORLD_GET_TIMESTEP = 204,
  WORLD_SET_TIMESTEP = 205,
  WORLD_GET_LENGTH_UNIT = 206,
  WORLD_SET_LENGTH_UNIT = 207,
  WORLD_GET_SOLVER_ITERS = 208,
  WORLD_SET_SOLVER_ITERS = 209,
  WORLD_GET_PGS_ITERS = 210,
  WORLD_SET_PGS_ITERS = 211,
  WORLD_GET_CCD_SUBSTEPS = 212,
  WORLD_SET_CCD_SUBSTEPS = 213,
  // WORLD QUERIES
  WORLD_CAST_RAY = 300,
  WORLD_CAST_RAY_AND_GET_NORMAL = 301,
  WORLD_INTERSECTIONS_WITH_RAY = 302,
  WORLD_CONTACT_PAIRS_WITH = 303,
  WORLD_INTERSECTION_PAIRS_WITH = 304,
  WORLD_INTERSECTION_PAIR = 305,
  WORLD_CAST_SHAPE = 306,
  // p402
  /** Many rays down one message: `RAY_BATCH_IN_STRIDE` numbers a ray in, a `Float32Array` of
   * `RAY_BATCH_OUT_STRIDE` numbers a ray back (transferred) */
  WORLD_CAST_RAY_BATCH = 307,

  // RIGID >= 400 && RIGID < 600
  CREATE_RIGID_BODY = 400,
  CREATE_RIGID_BODIES = 401,
  DELETE_RIGID_BODY = 402,
  DELETE_RIGID_BODIES = 403,
  RIGID_GET_USERDATA = 404,
  RIGID_SET_USERDATA = 405,
  RIGID_IS_VALID = 406,
  RIGID_LOCK_TRANSLATIONS = 407,
  RIGID_LOCK_ROTATIONS = 408,
  RIGID_SET_ENABLED_TRANSLATIONS = 409,
  RIGID_SET_ENABLED_ROTATIONS = 410,
  RIGID_DOMINANCE_GROUP = 411,
  RIGID_SET_DOMINANCE_GROUP = 412,
  RIGID_ADDITIONAL_SOLVER_ITERATIONS = 413,
  RIGID_SET_ADDITIONAL_SOLVER_ITERATIONS = 414,
  RIGID_ENABLE_CCD = 415,
  RIGID_SET_SOFT_CCD_PREDICTION = 416,
  RIGID_SOFT_CCD_PREDICTION = 417,
  // 418: RIGID_TRANSLATION, retired (p614 W5: the proxy reads the transform buffer)
  // 419: RIGID_ROTATION, retired (p614 W5: the proxy reads the transform buffer)
  RIGID_NEXT_TRANSLATION = 420,
  RIGID_NEXT_ROTATION = 421,
  RIGID_SET_TRANSLATION = 422,
  RIGID_SET_LINVEL = 423,
  RIGID_GRAVITY_SCALE = 424,
  RIGID_SET_GRAVITY_SCALE = 425,
  RIGID_SET_ROTATION = 426,
  RIGID_SET_ANGVEL = 427,
  RIGID_SET_NEXT_KINEMATIC_TRANSLATION = 428,
  RIGID_SET_NEXT_KINEMATIC_ROTATION = 429,
  // 430: RIGID_LINVEL, retired (p614 W5: the proxy reads the transform buffer)
  RIGID_VELOCITY_AT_POINT = 431,
  // 432: RIGID_ANGVEL, retired (p614 W5: the proxy reads the transform buffer)
  RIGID_MASS = 433,
  RIGID_EFFECTIVE_INV_MASS = 434,
  RIGID_INV_MASS = 435,
  RIGID_LOCAL_COM = 436,
  RIGID_WORLD_COM = 437,
  RIGID_INV_PRINCIPAL_INERTIA = 438,
  RIGID_PRINCIPAL_INERTIA = 439,
  RIGID_PRINCIPAL_INERTIA_LOCAL_FRAME = 440,
  RIGID_SLEEP = 441,
  RIGID_WAKE_UP = 442,
  RIGID_IS_CCD_ENABLED = 443,
  RIGID_NUM_COLLIDERS = 444,
  RIGID_COLLIDER = 445,
  RIGID_SET_ENABLED = 446,
  RIGID_IS_ENABLED = 447,
  RIGID_BODY_TYPE = 448,
  RIGID_SET_BODY_TYPE = 449,
  RIGID_IS_SLEEPING = 450,
  RIGID_IS_MOVING = 451,
  RIGID_IS_FIXED = 452,
  RIGID_IS_KINEMATIC = 453,
  RIGID_IS_DYNAMIC = 454,
  RIGID_LINEAR_DAMPING = 455,
  RIGID_ANGULAR_DAMPING = 456,
  RIGID_SET_LINEAR_DAMPING = 457,
  RIGID_SET_ANGULAR_DAMPING = 458,
  RIGID_RECOMPUTE_MASS_PROPERTIES = 459,
  RIGID_SET_ADDITIONAL_MASS = 460,
  RIGID_SET_ADDITIONAL_MASS_PROPERTIES = 461,
  RIGID_RESET_FORCES = 462,
  RIGID_RESET_TORQUES = 463,
  RIGID_ADD_FORCE = 464,
  RIGID_APPLY_IMPULSE = 465,
  RIGID_ADD_TORQUE = 466,
  RIGID_APPLY_TORQUE_IMPULSE = 467,
  RIGID_ADD_FORCE_AT_POINT = 468,
  RIGID_APPLY_IMPULSE_AT_POINT = 469,
  RIGID_USER_FORCE = 470,
  RIGID_USER_TORQUE = 471,
  /** A rigid body (optional) and its colliders in one message (see createRigidBodyWithColliders) */
  CREATE_PHYSICS_ENTITY = 472,
  // p352
  /** The REMOVED physics tier: body and colliders out of the world, state and ids kept */
  RIGID_DETACH = 473,
  // p352
  /** Back from the REMOVED physics tier */
  RIGID_REATTACH = 474,
  // p343
  /** Body positions read on a fixed step (the tier policy's `STEPS` cadence) */
  RIGID_READ_POSITIONS = 475,
  // p102 Phase 2
  /** One-way: sets (or clears) a body's own world bounds, replacing the world's */
  RIGID_SET_BOUNDS = 476,

  // COLLIDER >= 600 && COLLIDER < 800
  CREATE_COLLIDER = 600,
  CREATE_COLLIDERS = 601,
  DELETE_COLLIDER = 602,
  DELETE_COLLIDERS = 603,
  COLL_GET_USERDATA = 604,
  COLL_SET_USERDATA = 605,
  COLL_IS_VALID = 606,
  COLL_TRANSLATION = 607,
  COLL_ROTATION = 608,
  COLL_TRANSLATION_WRT_PARENT = 609,
  COLL_ROTATION_WRT_PARENT = 610,
  COLL_SET_TRANSLATION = 611,
  COLL_SET_ROTATION = 612,
  COLL_SET_TRANSLATION_WRT_PARENT = 613,
  COLL_SET_ROTATION_WRT_PARENT = 614,
  COLL_IS_SENSOR = 615,
  COLL_SET_SENSOR = 616,
  COLL_IS_ENABLED = 617,
  COLL_SET_ENABLED = 618,
  COLL_FRICTION = 619,
  COLL_SET_FRICTION = 620,
  COLL_RESTITUTION = 621,
  COLL_SET_RESTITUTION = 622,
  COLL_MASS = 623,
  COLL_DENSITY = 624,
  COLL_SET_DENSITY = 625,
  COLL_SET_MASS = 626,
  COLL_SET_MASS_PROPERTIES = 627,
  COLL_SHAPE_TYPE = 628,
  COLL_RADIUS = 629,
  COLL_HALF_HEIGHT = 630,
  COLL_HALF_EXTENTS = 631,
  COLL_COLLISION_GROUPS = 632,
  COLL_SET_COLLISION_GROUPS = 633,
  COLL_SOLVER_GROUPS = 634,
  COLL_SET_SOLVER_GROUPS = 635,
  COLL_CONTAINS_POINT = 636,
  COLL_VERTICES = 637,
  COLL_INDICES = 638,
  COLL_HEIGHTS = 639,
  COLL_NORMAL = 640,
  COLL_BORDER_RADIUS = 641,
  COLL_SET_FRICTION_COMBINE_RULE = 642,

  // JOINT >= 800 && JOINT < 1000
  CREATE_JOINT = 800,
  CREATE_JOINTS = 801,
  DELETE_JOINT = 802,
  DELETE_JOINTS = 803,
  JOINT_IS_VALID = 804,
  JOINT_BODY1_ID = 805,
  JOINT_BODY2_ID = 806,
  JOINT_ANCHOR1 = 807,
  JOINT_ANCHOR2 = 808,
  JOINT_SET_CONTACTS_ENABLED = 809,
  JOINT_CONTACTS_ENABLED = 810,
  JOINT_LIMITS_ENABLED = 811,
  JOINT_SET_LIMITS = 812,
  JOINT_CONFIGURE_MOTOR_MODEL = 813,
  JOINT_CONFIGURE_MOTOR_VELOCITY = 814,
  JOINT_CONFIGURE_MOTOR_POSITION = 815,
  JOINT_CONFIGURE_MOTOR = 816,
  JOINT_GET_USERDATA = 817,
  JOINT_SET_USERDATA = 818,
  // p406 Phase 1: a SPHERICAL or GENERIC joint's per-axis limits and motors
  JOINT_AXIS_LIMITS = 819,
  JOINT_SET_AXIS_LIMITS = 820,
  JOINT_CONFIGURE_AXIS_MOTOR_MODEL = 821,
  JOINT_CONFIGURE_AXIS_MOTOR_VELOCITY = 822,
  JOINT_CONFIGURE_AXIS_MOTOR_POSITION = 823,
  JOINT_CONFIGURE_AXIS_MOTOR = 824,

  // MULTIBODY_JOINT >= 1000 && MULTIBODY_JOINT < 1200 (p250)
  CREATE_MULTIBODY_JOINT = 1000,
  DELETE_MULTIBODY_JOINT = 1001,
  MULTIBODY_JOINT_IS_VALID = 1002,
  MULTIBODY_JOINT_CONTACTS_ENABLED = 1003,
  MULTIBODY_JOINT_SET_CONTACTS_ENABLED = 1004,
  MULTIBODY_JOINT_GET_USERDATA = 1005,
  MULTIBODY_JOINT_SET_USERDATA = 1006,
}
