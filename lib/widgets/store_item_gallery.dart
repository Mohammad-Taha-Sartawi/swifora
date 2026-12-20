import 'package:flutter/material.dart';

import '../services/theme_service.dart';
import 'store_menu_parts.dart';

/// An item's pictures for the customer (the owner, 2026-12-20: up to 3):
/// flip between them with a finger; «1 / 3» on the picture, dots and small
/// pictures under it; a tap opens them big. One picture shows as before,
/// without the count.
class StoreItemGallery extends StatefulWidget {
  final List<String> urls;
  final double height;

  const StoreItemGallery({super.key, required this.urls, this.height = 200});

  @override
  State<StoreItemGallery> createState() => _StoreItemGalleryState();
}

class _StoreItemGalleryState extends State<StoreItemGallery> {
  final _pages = PageController();
  int _at = 0;

  @override
  void dispose() {
    _pages.dispose();
    super.dispose();
  }

  void _show(int index) {
    setState(() => _at = index);
    _pages.animateToPage(
      index,
      duration: const Duration(milliseconds: 250),
      curve: Curves.easeOut,
    );
  }

  Future<void> _openBig() => showDialog<void>(
    context: context,
    builder: (_) => StoreItemPicturesViewer(urls: widget.urls, first: _at),
  );

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final urls = widget.urls;
    if (urls.isEmpty) return const SizedBox.shrink();
    if (urls.length == 1) {
      return GestureDetector(
        key: const Key('storeItemGallery'),
        onTap: _openBig,
        child: StoreMenuPicture(
          url: urls.first,
          width: double.infinity,
          height: widget.height,
        ),
      );
    }
    return Column(
      key: const Key('storeItemGallery'),
      children: [
        SizedBox(
          height: widget.height,
          child: Stack(
            children: [
              PageView.builder(
                controller: _pages,
                itemCount: urls.length,
                onPageChanged: (index) => setState(() => _at = index),
                itemBuilder: (_, index) => GestureDetector(
                  key: Key('storeItemGalleryPage:$index'),
                  onTap: _openBig,
                  child: StoreMenuPicture(
                    url: urls[index],
                    width: double.infinity,
                    height: widget.height,
                  ),
                ),
              ),
              PositionedDirectional(
                top: AppSpacing.sm,
                end: AppSpacing.sm,
                child: _Count(text: '${_at + 1} / ${urls.length}'),
              ),
            ],
          ),
        ),
        const SizedBox(height: AppSpacing.sm),
        Row(
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            for (var i = 0; i < urls.length; i++)
              AnimatedContainer(
                key: Key('storeItemGalleryDot:$i'),
                duration: const Duration(milliseconds: 200),
                margin: const EdgeInsets.symmetric(horizontal: 3),
                width: i == _at ? 18 : 6,
                height: 6,
                decoration: BoxDecoration(
                  color: i == _at ? scheme.primary : scheme.outlineVariant,
                  borderRadius: BorderRadius.circular(3),
                ),
              ),
          ],
        ),
        const SizedBox(height: AppSpacing.sm),
        Row(
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            for (var i = 0; i < urls.length; i++)
              Padding(
                padding: const EdgeInsets.symmetric(horizontal: 4),
                child: InkWell(
                  key: Key('storeItemGalleryThumb:$i'),
                  borderRadius: BorderRadius.circular(AppRadius.md),
                  onTap: () => _show(i),
                  child: DecoratedBox(
                    position: DecorationPosition.foreground,
                    decoration: BoxDecoration(
                      borderRadius: BorderRadius.circular(AppRadius.lg),
                      border: Border.all(
                        color: i == _at ? scheme.primary : Colors.transparent,
                        width: 2,
                      ),
                    ),
                    child: StoreMenuPicture(
                      url: urls[i],
                      width: 48,
                      height: 48,
                    ),
                  ),
                ),
              ),
          ],
        ),
      ],
    );
  }
}

/// «1 / 3» on a picture.
class _Count extends StatelessWidget {
  final String text;

  const _Count({required this.text});

  @override
  Widget build(BuildContext context) => Container(
    key: const Key('storeItemGalleryCount'),
    padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
    decoration: BoxDecoration(
      color: Colors.black.withValues(alpha: 0.55),
      borderRadius: BorderRadius.circular(12),
    ),
    child: Text(
      text,
      textDirection: TextDirection.ltr,
      style: const TextStyle(color: Colors.white, fontSize: 12),
    ),
  );
}

/// The pictures big, on the whole screen: flip between them, pinch to zoom.
class StoreItemPicturesViewer extends StatefulWidget {
  final List<String> urls;
  final int first;

  const StoreItemPicturesViewer({
    super.key,
    required this.urls,
    this.first = 0,
  });

  @override
  State<StoreItemPicturesViewer> createState() =>
      _StoreItemPicturesViewerState();
}

class _StoreItemPicturesViewerState extends State<StoreItemPicturesViewer> {
  late final _pages = PageController(initialPage: widget.first);
  late int _at = widget.first;

  @override
  void dispose() {
    _pages.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final urls = widget.urls;
    return Dialog.fullscreen(
      key: const Key('storeItemGalleryFull'),
      backgroundColor: Colors.black,
      child: Stack(
        children: [
          PageView.builder(
            controller: _pages,
            itemCount: urls.length,
            onPageChanged: (index) => setState(() => _at = index),
            itemBuilder: (_, index) => InteractiveViewer(
              maxScale: 4,
              child: Center(
                child: Image.network(
                  urls[index],
                  fit: BoxFit.contain,
                  errorBuilder: (_, _, _) => const Icon(
                    Icons.broken_image_outlined,
                    color: Colors.white54,
                    size: 48,
                  ),
                ),
              ),
            ),
          ),
          SafeArea(
            child: Padding(
              padding: const EdgeInsets.all(AppSpacing.sm),
              child: Row(
                children: [
                  IconButton(
                    key: const Key('storeItemGalleryClose'),
                    tooltip: MaterialLocalizations.of(
                      context,
                    ).closeButtonTooltip,
                    onPressed: () => Navigator.pop(context),
                    icon: const Icon(Icons.close, color: Colors.white),
                  ),
                  const Spacer(),
                  if (urls.length > 1)
                    _Count(text: '${_at + 1} / ${urls.length}'),
                ],
              ),
            ),
          ),
        ],
      ),
    );
  }
}
