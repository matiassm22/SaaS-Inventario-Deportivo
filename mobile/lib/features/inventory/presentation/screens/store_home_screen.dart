import 'package:flutter/material.dart';
import '../../../../core/constants/app_colors.dart';
import '../../../../core/theme/theme_controller.dart';
import '../../data/inventory_api_service.dart';
import '../../domain/models/store_item.dart';
import 'barcode_scanner_screen.dart';

class StoreHomeScreen extends StatefulWidget {
  final InventoryApiService? apiService;

  const StoreHomeScreen({super.key, this.apiService});

  @override
  State<StoreHomeScreen> createState() => _StoreHomeScreenState();
}

class _StoreHomeScreenState extends State<StoreHomeScreen> {
  late final InventoryApiService _apiService;
  late final bool _ownsApiService;
  final TextEditingController _searchController = TextEditingController();

  List<StoreItem> _items = <StoreItem>[];
  final Set<String> _busyKeys = <String>{};
  bool _isLoading = false;
  InventoryFetchStatus? _lastStatus;
  String? _errorBanner;
  String _searchQuery = '';

  @override
  void initState() {
    super.initState();
    _ownsApiService = widget.apiService == null;
    _apiService = widget.apiService ?? InventoryApiService();
    _loadInventory();
  }

  @override
  void dispose() {
    _searchController.dispose();
    if (_ownsApiService) {
      _apiService.dispose();
    }
    super.dispose();
  }

  String get _activeBranchTitle {
    if (_apiService.sucursalId != null && _items.isNotEmpty) {
      return _items.first.sucursalNombre;
    }
    if (_apiService.sucursalId != null) {
      return 'Sucursal ${_apiService.sucursalId}';
    }
    if (_items.isNotEmpty) {
      final uniqueBranches = _items.map((e) => e.sucursalNombre).toSet();
      if (uniqueBranches.length == 1) {
        return uniqueBranches.first;
      }
      return '${uniqueBranches.length} sucursales activas';
    }
    return _apiService.cadenaNombre;
  }

  Future<void> _loadInventory() async {
    setState(() {
      _isLoading = true;
      _errorBanner = null;
    });

    final result = await _apiService.fetchStoreInventory();
    if (!mounted) return;

    if (result.isSuccess) {
      setState(() {
        _items = result.items;
        _lastStatus = result.status;
        _errorBanner = null;
        _isLoading = false;
      });
      return;
    }

    setState(() {
      _lastStatus = result.status;
      _errorBanner = result.error ?? 'Error al cargar inventario.';
      _isLoading = false;
    });

    if (result.isUnauthorized) {
      await _showLoginDialog();
    }
  }

  Future<void> _showLoginDialog() async {
    final loggedIn = await showDialog<bool>(
      context: context,
      builder: (_) => _StoreLoginDialog(apiService: _apiService),
    );
    if (loggedIn == true && mounted) {
      await _apiService.fetchProfile();
      if (!mounted) return;
      await _loadInventory();
    }
  }

  Future<void> _handleLogout() async {
    _apiService.clearSession();
    setState(() {
      _items = <StoreItem>[];
      _errorBanner = null;
    });
    await _loadInventory();
  }

  Future<void> _openScanner() async {
    final scannedCode = await Navigator.of(context).push<String>(
      MaterialPageRoute<String>(builder: (context) => const BarcodeScannerScreen()),
    );

    if (scannedCode != null && scannedCode.isNotEmpty && mounted) {
      final palette = AppColors.of(context);
      setState(() {
        _searchQuery = scannedCode;
        _searchController.text = scannedCode;
      });
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
            'Código escaneado: $scannedCode',
            style: TextStyle(color: palette.accentForeground, fontWeight: FontWeight.bold),
          ),
          backgroundColor: palette.optimalGreen,
          duration: const Duration(seconds: 2),
        ),
      );
    }
  }

  Future<void> _handleConfirmItem(StoreItem item) async {
    if (!_apiService.isAuthenticated) {
      await _showLoginDialog();
      return;
    }

    final key = item.compositeKey;
    if (_busyKeys.contains(key)) return;

    final previousCounted = item.isCounted;
    setState(() {
      _busyKeys.add(key);
      item.isCounted = true;
    });

    final result = await _apiService.adjustStoreCount(
      item.sku,
      item.stockActual,
      sucursalId: item.sucursalCodigo,
      observacion: 'Conteo físico confirmado en app móvil',
    );

    if (!mounted) return;
    setState(() {
      _busyKeys.remove(key);
      if (!result.success) {
        item.isCounted = previousCounted;
      }
    });

    final palette = AppColors.of(context);
    final feedback = result.success
        ? 'Conteo verificado y sincronizado para ${item.sku} (${item.stockActual} u.)'
        : (result.message ?? 'No fue posible confirmar el conteo en el servidor.');
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(
        content: Text(feedback, style: TextStyle(color: palette.textPrimary)),
        backgroundColor: palette.surface,
        action: result.requiresAuth
            ? SnackBarAction(label: 'Iniciar sesión', onPressed: _showLoginDialog)
            : null,
        duration: const Duration(seconds: 3),
      ),
    );
  }

  AlertLevel _computeLevel(int stockActual, int stockMinimo) {
    if (stockActual == 0 || stockActual <= (stockMinimo * 0.5).ceil()) {
      return AlertLevel.critical;
    }
    if (stockActual <= stockMinimo) {
      return AlertLevel.warning;
    }
    if (stockMinimo > 0 && stockActual > stockMinimo * 2.5) {
      return AlertLevel.overstock;
    }
    return AlertLevel.optimal;
  }

  Future<void> _handleRecordSale(StoreItem item) async {
    if (item.stockActual <= 0) return;

    if (!_apiService.isAuthenticated) {
      await _showLoginDialog();
      return;
    }

    final key = item.compositeKey;
    if (_busyKeys.contains(key)) return;

    final previousStock = item.stockActual;
    final previousLevel = item.level;

    setState(() {
      _busyKeys.add(key);
      item.stockActual = item.stockActual - 1;
      item.level = _computeLevel(item.stockActual, item.stockMinimo);
    });

    final result = await _apiService.recordStoreSale(
      item.sku,
      1,
      sucursalId: item.sucursalCodigo,
    );

    if (!mounted) return;
    setState(() {
      _busyKeys.remove(key);
      if (!result.success) {
        item.stockActual = previousStock;
        item.level = previousLevel;
      } else if (result.updatedStock != null) {
        item.stockActual = result.updatedStock!;
        item.level = _computeLevel(item.stockActual, item.stockMinimo);
      }
    });

    final palette = AppColors.of(context);
    final feedback = result.success
        ? 'Venta registrada (-1 u.) en ${item.sku}. Stock actual: ${item.stockActual} u.'
        : (result.message ?? 'No fue posible sincronizar la venta.');
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(
        content: Text(feedback, style: TextStyle(color: palette.textPrimary)),
        backgroundColor: palette.surface,
        action: result.requiresAuth
            ? SnackBarAction(label: 'Iniciar sesión', onPressed: _showLoginDialog)
            : null,
        duration: const Duration(seconds: 3),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final palette = AppColors.of(context);
    final isDark = Theme.of(context).brightness == Brightness.dark;
    final isConnected = _lastStatus == InventoryFetchStatus.ok;

    final filtered = _items
        .where((x) =>
            x.title.toLowerCase().contains(_searchQuery.toLowerCase()) ||
            x.sku.toLowerCase().contains(_searchQuery.toLowerCase()))
        .toList();

    final criticalCount = _items.where((x) => x.level == AlertLevel.critical).length;
    final warningCount = _items.where((x) => x.level == AlertLevel.warning).length;
    final optimalCount = _items.where((x) => x.level == AlertLevel.optimal).length;
    final overstockCount = _items.where((x) => x.level == AlertLevel.overstock).length;

    return Scaffold(
      backgroundColor: palette.background,
      appBar: AppBar(
        backgroundColor: palette.background,
        elevation: 0,
        title: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              'SportStock',
              style: TextStyle(fontWeight: FontWeight.bold, fontSize: 18, color: palette.textPrimary),
            ),
            Text(
              _activeBranchTitle,
              style: TextStyle(fontSize: 12, color: palette.textMuted),
              overflow: TextOverflow.ellipsis,
            ),
          ],
        ),
        actions: [
          IconButton(
            icon: Icon(
              isDark ? Icons.light_mode_outlined : Icons.dark_mode_outlined,
              color: palette.textSecondary,
            ),
            tooltip: isDark ? 'Cambiar a Modo Claro' : 'Cambiar a Modo Oscuro',
            onPressed: () => toggleAppThemeMode(context),
          ),
          IconButton(
            icon: Icon(Icons.qr_code_scanner, color: palette.optimalGreen),
            tooltip: 'Escanear SKU',
            onPressed: _openScanner,
          ),
          if (_apiService.isAuthenticated)
            IconButton(
              icon: Icon(Icons.logout, color: palette.textSecondary),
              tooltip: 'Cerrar sesión',
              onPressed: _handleLogout,
            )
          else
            IconButton(
              icon: Icon(Icons.login, color: palette.warningAmber),
              tooltip: 'Iniciar sesión JWT',
              onPressed: _showLoginDialog,
            ),
          CircleAvatar(
            radius: 16,
            backgroundColor: palette.optimalGreenBg,
            child: Text(
              _apiService.userInitials,
              style: TextStyle(fontSize: 10, color: palette.optimalGreen, fontWeight: FontWeight.bold),
            ),
          ),
          const SizedBox(width: 12),
        ],
      ),
      floatingActionButton: FloatingActionButton.extended(
        backgroundColor: palette.optimalGreen,
        foregroundColor: palette.accentForeground,
        icon: const Icon(Icons.qr_code_scanner),
        label: const Text('Escanear', style: TextStyle(fontWeight: FontWeight.bold)),
        onPressed: _openScanner,
      ),
      body: RefreshIndicator(
        color: palette.optimalGreen,
        backgroundColor: palette.surface,
        onRefresh: _loadInventory,
        child: SingleChildScrollView(
          physics: const AlwaysScrollableScrollPhysics(),
          padding: const EdgeInsets.all(16),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                children: [
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          'Panel de Tienda',
                          style: TextStyle(
                            fontSize: 20,
                            fontWeight: FontWeight.bold,
                            color: palette.textPrimary,
                          ),
                          overflow: TextOverflow.ellipsis,
                        ),
                        const SizedBox(height: 4),
                        Text(
                          '${_apiService.cadenaNombre} · ${_apiService.userName}',
                          style: TextStyle(fontSize: 12, color: palette.textMuted),
                          overflow: TextOverflow.ellipsis,
                        ),
                      ],
                    ),
                  ),
                  Container(
                    padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
                    decoration: BoxDecoration(
                      color: isConnected ? palette.optimalGreenBg : palette.warningAmberBg,
                      borderRadius: BorderRadius.circular(20),
                    ),
                    child: Text(
                      isConnected ? 'API en línea' : 'Sin sincronizar',
                      style: TextStyle(
                        fontSize: 11,
                        fontWeight: FontWeight.bold,
                        color: isConnected ? palette.optimalGreen : palette.warningAmber,
                      ),
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 12),

              if (!_apiService.isAuthenticated)
                Container(
                  width: double.infinity,
                  margin: const EdgeInsets.only(bottom: 12),
                  padding: const EdgeInsets.all(12),
                  decoration: BoxDecoration(
                    color: palette.warningAmberBg,
                    borderRadius: BorderRadius.circular(10),
                    border: Border.all(color: palette.warningAmber),
                  ),
                  child: Row(
                    children: [
                      Expanded(
                        child: Text(
                          'Modo consulta pública. Inicia sesión para confirmar conteos o registrar ventas.',
                          style: TextStyle(fontSize: 12, color: palette.warningAmber),
                        ),
                      ),
                      TextButton(
                        onPressed: _showLoginDialog,
                        child: const Text('Ingresar'),
                      ),
                    ],
                  ),
                ),

              if (_errorBanner != null)
                Container(
                  width: double.infinity,
                  margin: const EdgeInsets.only(bottom: 12),
                  padding: const EdgeInsets.all(12),
                  decoration: BoxDecoration(
                    color: palette.criticalRedBg,
                    borderRadius: BorderRadius.circular(10),
                    border: Border.all(color: palette.criticalRed),
                  ),
                  child: Row(
                    children: [
                      Expanded(
                        child: Text(
                          _errorBanner!,
                          style: TextStyle(fontSize: 12, color: palette.criticalRed),
                        ),
                      ),
                      TextButton(
                        onPressed: _loadInventory,
                        child: const Text('Reintentar'),
                      ),
                    ],
                  ),
                ),

              Container(
                padding: const EdgeInsets.symmetric(vertical: 14, horizontal: 8),
                decoration: BoxDecoration(
                  color: palette.surface,
                  borderRadius: BorderRadius.circular(12),
                  border: Border.all(color: palette.border),
                ),
                child: Row(
                  mainAxisAlignment: MainAxisAlignment.spaceAround,
                  children: [
                    _buildCounter(palette, '$criticalCount', 'Críticos', palette.criticalRed),
                    _buildDivider(palette),
                    _buildCounter(palette, '$warningCount', 'Preventivos', palette.warningAmber),
                    _buildDivider(palette),
                    _buildCounter(palette, '$optimalCount', 'Óptimos', palette.optimalGreen),
                    _buildDivider(palette),
                    _buildCounter(palette, '$overstockCount', 'Sobrestock', palette.overstockBlue),
                  ],
                ),
              ),
              const SizedBox(height: 16),

              TextField(
                controller: _searchController,
                style: TextStyle(color: palette.textPrimary, fontSize: 14),
                onChanged: (val) => setState(() => _searchQuery = val),
                decoration: InputDecoration(
                  hintText: 'Buscar SKU o producto...',
                  hintStyle: TextStyle(fontSize: 13, color: palette.textMuted),
                  prefixIcon: Icon(Icons.search, color: palette.textMuted),
                  suffixIcon: _searchQuery.isNotEmpty
                      ? IconButton(
                          tooltip: 'Limpiar búsqueda',
                          icon: Icon(Icons.clear, color: palette.textMuted, size: 18),
                          onPressed: () {
                            _searchController.clear();
                            setState(() => _searchQuery = '');
                          },
                        )
                      : IconButton(
                          tooltip: 'Escanear código de barras',
                          icon: Icon(Icons.qr_code_scanner, color: palette.optimalGreen),
                          onPressed: _openScanner,
                        ),
                  filled: true,
                  fillColor: palette.surface,
                  contentPadding: const EdgeInsets.symmetric(vertical: 0, horizontal: 16),
                  border: OutlineInputBorder(
                    borderRadius: BorderRadius.circular(10),
                    borderSide: BorderSide(color: palette.border),
                  ),
                  enabledBorder: OutlineInputBorder(
                    borderRadius: BorderRadius.circular(10),
                    borderSide: BorderSide(color: palette.border),
                  ),
                  focusedBorder: OutlineInputBorder(
                    borderRadius: BorderRadius.circular(10),
                    borderSide: BorderSide(color: palette.optimalGreen, width: 1.5),
                  ),
                ),
              ),
              const SizedBox(height: 20),

              Row(
                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                children: [
                  Text(
                    'Prioridad para hoy',
                    style: TextStyle(fontSize: 16, fontWeight: FontWeight.bold, color: palette.textPrimary),
                  ),
                  if (_isLoading)
                    SizedBox(
                      width: 16,
                      height: 16,
                      child: CircularProgressIndicator(strokeWidth: 2, color: palette.optimalGreen),
                    ),
                ],
              ),
              const SizedBox(height: 12),

              if (filtered.isEmpty && !_isLoading)
                Container(
                  width: double.infinity,
                  padding: const EdgeInsets.all(24),
                  decoration: BoxDecoration(
                    color: palette.surface,
                    borderRadius: BorderRadius.circular(12),
                    border: Border.all(color: palette.border),
                  ),
                  child: Column(
                    children: [
                      Icon(Icons.search_off, color: palette.textMuted, size: 36),
                      const SizedBox(height: 8),
                      Text(
                        _searchQuery.isEmpty
                            ? 'No hay registros cargados en esta sucursal'
                            : 'No se encontró el SKU "$_searchQuery"',
                        style: TextStyle(color: palette.textMuted, fontSize: 13),
                      ),
                    ],
                  ),
                )
              else
                ...filtered.map((item) => _buildAlertCard(palette, item)),
              const SizedBox(height: 70),
            ],
          ),
        ),
      ),
    );
  }

  Widget _buildCounter(AppPalette palette, String count, String label, Color color) {
    return Column(
      children: [
        Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            Container(width: 8, height: 8, decoration: BoxDecoration(color: color, shape: BoxShape.circle)),
            const SizedBox(width: 6),
            Text(count, style: TextStyle(fontSize: 18, fontWeight: FontWeight.bold, color: palette.textPrimary)),
          ],
        ),
        const SizedBox(height: 4),
        Text(label, style: TextStyle(fontSize: 10, color: palette.textMuted)),
      ],
    );
  }

  Widget _buildDivider(AppPalette palette) {
    return Container(width: 1, height: 28, color: palette.border);
  }

  Widget _buildAlertCard(AppPalette palette, StoreItem item) {
    final isCritical = item.level == AlertLevel.critical;
    final isWarning = item.level == AlertLevel.warning;
    final isOverstock = item.level == AlertLevel.overstock;
    final isBusy = _busyKeys.contains(item.compositeKey);

    final badgeBg = isCritical
        ? palette.criticalRedBg
        : isWarning
            ? palette.warningAmberBg
            : isOverstock
                ? palette.overstockBlueBg
                : palette.optimalGreenBg;
    final badgeFg = isCritical
        ? palette.criticalRed
        : isWarning
            ? palette.warningAmber
            : isOverstock
                ? palette.overstockBlue
                : palette.optimalGreen;
    final badgeText = isCritical
        ? 'Quiebre inminente'
        : isWarning
            ? 'Preventivo'
            : isOverstock
                ? 'Sobrestock'
                : 'Óptimo';

    return Container(
      margin: const EdgeInsets.only(bottom: 12),
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: palette.surface,
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: palette.border),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            mainAxisAlignment: MainAxisAlignment.spaceBetween,
            children: [
              Container(
                padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
                decoration: BoxDecoration(
                  color: badgeBg,
                  borderRadius: BorderRadius.circular(6),
                ),
                child: Text(
                  badgeText,
                  style: TextStyle(fontSize: 10, fontWeight: FontWeight.bold, color: badgeFg),
                ),
              ),
              Text(
                '${item.sku} · ${item.sucursalCodigo}',
                style: TextStyle(fontSize: 10, color: palette.textMuted, fontFamily: 'monospace'),
              ),
            ],
          ),
          const SizedBox(height: 10),
          Text(item.title, style: TextStyle(fontSize: 15, fontWeight: FontWeight.bold, color: palette.textPrimary)),
          Text(item.variant, style: TextStyle(fontSize: 11, color: palette.textMuted)),
          const SizedBox(height: 12),
          Container(
            padding: const EdgeInsets.symmetric(vertical: 8, horizontal: 12),
            decoration: BoxDecoration(color: palette.background, borderRadius: BorderRadius.circular(8)),
            child: Row(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text('Stock actual', style: TextStyle(fontSize: 9, color: palette.textMuted)),
                    Text(
                      '${item.stockActual} u.',
                      style: TextStyle(fontSize: 14, fontWeight: FontWeight.bold, color: badgeFg),
                    ),
                  ],
                ),
                Container(width: 1, height: 20, color: palette.border),
                Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text('Mínimo requerido', style: TextStyle(fontSize: 9, color: palette.textMuted)),
                    Text(
                      '${item.stockMinimo} u.',
                      style: TextStyle(fontSize: 14, fontWeight: FontWeight.bold, color: palette.textPrimary),
                    ),
                  ],
                ),
                Container(width: 1, height: 20, color: palette.border),
                Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text('Llega reposición', style: TextStyle(fontSize: 9, color: palette.textMuted)),
                    Text(
                      item.etaReposicion,
                      style: TextStyle(fontSize: 12, fontWeight: FontWeight.bold, color: palette.optimalGreen),
                    ),
                  ],
                ),
              ],
            ),
          ),
          const SizedBox(height: 12),
          Row(
            children: [
              Expanded(
                flex: 3,
                child: SizedBox(
                  height: 38,
                  child: OutlinedButton(
                    style: OutlinedButton.styleFrom(
                      foregroundColor: item.isCounted ? palette.textMuted : palette.optimalGreen,
                      side: BorderSide(color: item.isCounted ? palette.border : palette.optimalGreen),
                      backgroundColor: item.isCounted ? palette.optimalGreenBg : Colors.transparent,
                      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(8)),
                    ),
                    onPressed: isBusy ? null : () => _handleConfirmItem(item),
                    child: Row(
                      mainAxisAlignment: MainAxisAlignment.center,
                      children: [
                        if (item.isCounted) const Icon(Icons.check, size: 15),
                        if (item.isCounted) const SizedBox(width: 4),
                        Text(
                          isBusy
                              ? 'Guardando...'
                              : item.isCounted
                                  ? 'Confirmado'
                                  : 'Confirmar rack',
                          style: const TextStyle(fontSize: 11, fontWeight: FontWeight.bold),
                        ),
                      ],
                    ),
                  ),
                ),
              ),
              const SizedBox(width: 8),
              Expanded(
                flex: 2,
                child: SizedBox(
                  height: 38,
                  child: OutlinedButton(
                    style: OutlinedButton.styleFrom(
                      foregroundColor: palette.overstockBlue,
                      side: BorderSide(color: palette.overstockBlue),
                      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(8)),
                    ),
                    onPressed: (!isBusy && item.stockActual > 0) ? () => _handleRecordSale(item) : null,
                    child: const Text(
                      'Venta (-1)',
                      style: TextStyle(fontSize: 11, fontWeight: FontWeight.bold),
                    ),
                  ),
                ),
              ),
            ],
          ),
        ],
      ),
    );
  }
}

class _StoreLoginDialog extends StatefulWidget {
  final InventoryApiService apiService;

  const _StoreLoginDialog({required this.apiService});

  @override
  State<_StoreLoginDialog> createState() => _StoreLoginDialogState();
}

class _StoreLoginDialogState extends State<_StoreLoginDialog> {
  late final TextEditingController _emailCtrl;
  late final TextEditingController _passCtrl;
  String? _errorMsg;
  bool _submitting = false;

  @override
  void initState() {
    super.initState();
    _emailCtrl = TextEditingController(text: 'tienda@marathonsports.cl');
    _passCtrl = TextEditingController(text: 'Password123!');
  }

  @override
  void dispose() {
    _emailCtrl.dispose();
    _passCtrl.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    setState(() {
      _submitting = true;
      _errorMsg = null;
    });
    final res = await widget.apiService.authenticate(
      email: _emailCtrl.text,
      password: _passCtrl.text,
    );
    if (!mounted) return;
    if (res.success) {
      Navigator.of(context).pop(true);
    } else {
      setState(() {
        _submitting = false;
        _errorMsg = res.error ?? 'Error de autenticación';
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final palette = AppColors.of(context);
    return AlertDialog(
      backgroundColor: palette.surface,
      title: Text(
        'Sesión de Tienda (JWT)',
        style: TextStyle(color: palette.textPrimary, fontSize: 16, fontWeight: FontWeight.bold),
      ),
      content: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            'Cuenta demo académica precargada (Encargado de Tienda).',
            style: TextStyle(color: palette.textMuted, fontSize: 11),
          ),
          const SizedBox(height: 8),
          if (_errorMsg != null)
            Padding(
              padding: const EdgeInsets.only(bottom: 10),
              child: Text(_errorMsg!, style: TextStyle(color: palette.criticalRed, fontSize: 12)),
            ),
          TextField(
            controller: _emailCtrl,
            keyboardType: TextInputType.emailAddress,
            style: TextStyle(color: palette.textPrimary, fontSize: 13),
            decoration: InputDecoration(
              labelText: 'Correo corporativo',
              labelStyle: TextStyle(color: palette.textMuted, fontSize: 12),
            ),
          ),
          const SizedBox(height: 10),
          TextField(
            controller: _passCtrl,
            obscureText: true,
            style: TextStyle(color: palette.textPrimary, fontSize: 13),
            decoration: InputDecoration(
              labelText: 'Contraseña',
              labelStyle: TextStyle(color: palette.textMuted, fontSize: 12),
            ),
          ),
        ],
      ),
      actions: [
        TextButton(
          onPressed: _submitting ? null : () => Navigator.of(context).pop(false),
          child: const Text('Cancelar'),
        ),
        ElevatedButton(
          style: ElevatedButton.styleFrom(backgroundColor: palette.optimalGreen),
          onPressed: _submitting ? null : _submit,
          child: Text(
            _submitting ? 'Verificando...' : 'Ingresar',
            style: TextStyle(color: palette.accentForeground),
          ),
        ),
      ],
    );
  }
}
